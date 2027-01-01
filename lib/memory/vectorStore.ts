import { supabase } from '@/lib/supabaseClient';
import { generateEmbeddingWithMetadata } from '@/lib/memory/embedding';

export type MemoryType = 'conversation_summary' | 'fact' | 'preference' | 'code_chunk';
export type MemoryScope = 'conversation' | 'user' | 'workspace';

export interface MemoryWriteOptions {
    reportRateLimit?: boolean;
    scope?: MemoryScope;
    workspaceId?: string | null;
}

export interface Memory {
    id: string;
    userId: string;
    content: string;
    type: MemoryType;
    metadata?: any;
    similarity?: number;
    createdAt: string;
}

function buildEmbeddingColumnPatch(embeddingResult: Awaited<ReturnType<typeof generateEmbeddingWithMetadata>>) {
  const now = new Date().toISOString();
  if (
    !embeddingResult ||
    !Array.isArray(embeddingResult.vector) ||
    embeddingResult.vector.length === 0 ||
    embeddingResult.vector.every((v) => v === 0)
  ) {
    return {};
  }
  return embeddingResult.dimension === 768
    ? {
        embedding: embeddingResult.vector,
        embedding_768: embeddingResult.vector,
        embedding_provider: embeddingResult.provider,
        embedding_model: embeddingResult.model,
        embedding_updated_at: now,
      }
    : {
        embedding_3072: embeddingResult.vector,
        embedding_provider: embeddingResult.provider,
        embedding_model: embeddingResult.model,
        embedding_updated_at: now,
      };
}

function getMemoryRpcName(dimension: 768 | 3072): 'match_memories_768' | 'match_memories_3072' {
    return dimension === 768 ? 'match_memories_768' : 'match_memories_3072';
}

/**
 * Lists memories for a user with pagination.
 */
export async function listMemories(
    userId: string,
    limit: number = 20,
    offset: number = 0
): Promise<Memory[]> {
    try {
        const { safeDecompress } = await import('@/lib/compression');

        const { data, error } = await supabase
            .from('memory_bank')
            .select('*')
            .eq('user_id', userId)
            .order('extracted_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (error) throw error;

        return data.map((item: any) => ({
            id: item.id,
            userId: userId,
            content: safeDecompress(item.content),
            type: item.type,
            metadata: item.metadata,
            createdAt: item.extracted_at
        }));
    } catch (error) {
        console.error('Error listing memories:', error);
        return [];
    }
}

/**
 * Stores a new memory in Supabase with provider/dimension-aware embeddings.
 */
export async function storeMemory(
    userId: string,
    content: string,
    type: MemoryType,
    metadata: any = {},
    options: MemoryWriteOptions = {}
): Promise<string | null> {
    const normalizedUserId = typeof userId === 'string' ? userId.trim() : '';

    if (!normalizedUserId) {
        console.warn('[MemoryStore] Skipping memory_bank insert without userId', {
            type,
            scope: options.scope || 'conversation',
            workspaceId: options.workspaceId ?? null,
            source: metadata?.source ?? null,
            featureType: metadata?.featureType ?? null,
            title: metadata?.title ?? null,
        });
        return null;
    }

    try {
        const embeddingResult = await generateEmbeddingWithMetadata(content);

        const { compress } = await import('@/lib/compression');
        const compressedContent = compress(content);
        const scope: MemoryScope = options.scope || 'conversation';
        const normalizedMetadata = {
            ...metadata,
            ...(scope === 'workspace' && options.workspaceId
                ? { workspaceId: options.workspaceId, scopeHint: 'workspace', scopeLocked: true, allowUserPromotion: false }
                : {}),
        };

        const insertPayload: any = {
            user_id: normalizedUserId,
            content: compressedContent,
            // Plain-text shadow for lexical FTS (content itself is LZ-compressed).
            content_search: content,
            type,
            scope,
            metadata: normalizedMetadata,
        };

        const embeddingPatch = buildEmbeddingColumnPatch(embeddingResult);
        if (embeddingPatch) {
            Object.assign(insertPayload, embeddingPatch);
        }

        const { data, error } = await supabase
            .from('memory_bank')
            .insert(insertPayload)
            .select('id')
            .single();

        if (error) {
            throw error;
        }

        return data.id;
    } catch (error) {
        if (options.reportRateLimit && (error as { status?: number })?.status === 429) throw error;
        console.error('Memory storage unavailable');
        return null;
    }
}

/**
 * Helper to generate embeddings concurrently with a concurrency limit.
 */
async function getEmbeddingsConcurrent(
    contents: string[],
    concurrencyLimit: number = 15
): Promise<Array<Awaited<ReturnType<typeof generateEmbeddingWithMetadata>>>> {
    const results: Array<Awaited<ReturnType<typeof generateEmbeddingWithMetadata>>> = new Array(contents.length);
    let index = 0;

    async function worker() {
        while (index < contents.length) {
            const currentIndex = index++;
            try {
                results[currentIndex] = await generateEmbeddingWithMetadata(contents[currentIndex]);
            } catch (err) {
                console.error(`[VectorStore] Failed to generate embedding for index ${currentIndex}:`, err);
                throw err;
            }
        }
    }

    const workers = [];
    for (let i = 0; i < Math.min(concurrencyLimit, contents.length); i++) {
        workers.push(worker());
    }
    await Promise.all(workers);
    return results;
}

/**
 * Deletes stale code chunks for a specific file and workspace.
 */
export async function deleteCodeChunks(filePath: string, workspaceId: string): Promise<boolean> {
    try {
        const { error } = await supabase
            .from('memory_bank')
            .delete()
            .eq('type', 'code_chunk')
            .eq('metadata->>workspaceId', workspaceId)
            .eq('metadata->>path', filePath);

        if (error) throw error;
        return true;
    } catch (error) {
        console.error('[VectorStore] Error deleting stale code chunks:', error);
        return false;
    }
}

/**
 * Stores multiple memories in bulk, batching them into blocks of 100.
 * Generates embeddings concurrently with a limit of 15 concurrent calls.
 */
export async function storeMemoriesBulk(
    userId: string,
    memories: Array<{ content: string; type: MemoryType; metadata?: any }>,
    options: MemoryWriteOptions = {}
): Promise<string[]> {
    const normalizedUserId = typeof userId === 'string' ? userId.trim() : '';
    if (!normalizedUserId) {
        console.warn('[MemoryStoreBulk] Skipping bulk insert without userId');
        return [];
    }

    if (memories.length === 0) {
        return [];
    }

    const { compress } = await import('@/lib/compression');
    const insertedIds: string[] = [];

    // Process in batches of 100 memories
    const BATCH_SIZE = 100;
    for (let i = 0; i < memories.length; i += BATCH_SIZE) {
        const batch = memories.slice(i, i + BATCH_SIZE);
        
        // 1. Generate embeddings concurrently (max 15 in parallel)
        const contents = batch.map(m => m.content);
        const embeddings = await getEmbeddingsConcurrent(contents, 15);

        // 2. Prepare bulk insert payload
        const scope: MemoryScope = options.scope || 'conversation';
        const insertPayload = await Promise.all(batch.map(async (m, index) => {
            const compressedContent = compress(m.content);
            const embeddingResult = embeddings[index];
            const normalizedMetadata = {
                ...m.metadata,
                ...(scope === 'workspace' && options.workspaceId
                    ? { workspaceId: options.workspaceId, scopeHint: 'workspace', scopeLocked: true, allowUserPromotion: false }
                    : {}),
            };

            return {
                user_id: normalizedUserId,
                content: compressedContent,
                // Plain-text shadow for lexical FTS (content is LZ-compressed).
                content_search: m.content,
                type: m.type,
                scope,
                metadata: normalizedMetadata,
                ...buildEmbeddingColumnPatch(embeddingResult),
            };
        }));

        // 3. Bulk insert to Supabase
        const { data, error } = await supabase
            .from('memory_bank')
            .insert(insertPayload)
            .select('id');

        if (error) {
            console.error('[MemoryStoreBulk] Supabase bulk insert error:', error);
            throw error;
        }

        if (data) {
            data.forEach((row: any) => insertedIds.push(row.id));
        }
    }

    return insertedIds;
}

/**
 * Searches for relevant memories using dimension-aware vector similarity RPCs.
 */
export async function searchMemories(
    userId: string,
    query: string,
    limit: number = 5,
    featureType?: string,
    metadataFilter: Record<string, any> = {}
): Promise<Memory[]> {
    try {
        const embeddingResult = await generateEmbeddingWithMetadata(query);
        const { safeDecompress } = await import('@/lib/compression');

        // Degraded embedding (zero vector): NEVER run pgvector retrieval — a
        // zero vector matches nothing meaningful. Route to lexical FTS over
        // the plain-text shadow column instead.
        if (embeddingResult.degraded) {
            console.info('[VectorStore] Embedding degraded — lexical retrieval', {
                provider: embeddingResult.provider,
            });
            const { data: lexical, error: lexicalError } = await supabase.rpc('search_memories_lexical', {
                query_text: query,
                match_count: limit,
                filter_user_id: userId,
                filter_feature_type: featureType || null,
            });
            if (lexicalError) {
                // RPC not deployed yet → no retrieval rather than nonsense
                // vector retrieval. Progressive rollout, same as RRF.
                console.warn('[VectorStore] search_memories_lexical unavailable:', lexicalError?.message);
                return [];
            }
            return lexical.map((item: any) => ({
                id: item.id,
                userId: userId,
                content: safeDecompress(item.content),
                type: item.type,
                metadata: item.metadata,
                similarity: item.similarity,
                createdAt: item.created_at
            }));
        }

        const rpcName = getMemoryRpcName(embeddingResult.dimension);

        console.info('[VectorStore] Using retrieval lane', {
            rpcName,
            provider: embeddingResult.provider,
            model: embeddingResult.model,
            dimension: embeddingResult.dimension,
        });

        const { data, error } = await supabase.rpc(rpcName, {
            query_embedding: embeddingResult.vector,
            match_threshold: 0.5,
            match_count: limit,
            filter_user_id: userId,
            filter_feature_type: featureType || null,
            metadata_filter: metadataFilter,
            // Model-aware retrieval (3072 lane only): GA-model queries match
            // GA-model vectors. Rows still carrying preview-model embeddings
            // are progressively re-embedded (backfill) and match once re-embedded.
            ...(embeddingResult.dimension === 3072
                ? { filter_embedding_model: embeddingResult.model }
                : {}),
        });

        if (error) {
            console.error('Supabase search error:', error);
            throw error;
        }

        return data.map((item: any) => ({
            id: item.id,
            userId: userId,
            content: safeDecompress(item.content),
            type: item.type,
            metadata: item.metadata,
            similarity: item.similarity,
            createdAt: item.created_at
        }));

    } catch (error) {
        console.error('Error searching memories:', error);
        return [];
    }
}

export async function getMemoryStats(userId: string): Promise<{
    totalMemories: number;
    lastInteractionDate: Date | undefined;
}> {
    try {
        const { count, error: countError } = await supabase
            .from('memory_bank')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId);

        if (countError) throw countError;

        const { data: lastMemory } = await supabase
            .from('memory_bank')
            .select('created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

        return {
            totalMemories: count || 0,
            lastInteractionDate: lastMemory ? new Date(lastMemory.created_at) : undefined
        };
    } catch (error) {
        console.error('Error getting memory stats:', error);
        return { totalMemories: 0, lastInteractionDate: undefined };
    }
}

export async function getMemoryCount(userId: string): Promise<number> {
    try {
        const { count, error } = await supabase
            .from('memory_bank')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId);

        if (error) throw error;

        return count || 0;
    } catch (error) {
        console.error('Error getting memory count:', error);
        return 0;
    }
}

export async function deleteMemory(memoryId: string, userId: string): Promise<boolean> {
    try {
        const { error } = await supabase
            .from('memory_bank')
            .delete()
            .eq('id', memoryId)
            .eq('user_id', userId);

        if (error) throw error;
        return true;
    } catch (error) {
        console.error('Error deleting memory:', error);
        return false;
    }
}

const MAX_MEMORY_CONTENT_LENGTH = 50000;

export async function updateMemory(
    memoryId: string,
    userId: string,
    newContent: string
): Promise<boolean> {
    if (!newContent || newContent.trim().length === 0) {
        console.error('Cannot update memory with empty content');
        return false;
    }
    if (newContent.length > MAX_MEMORY_CONTENT_LENGTH) {
        console.error(`Memory content exceeds maximum length of ${MAX_MEMORY_CONTENT_LENGTH}`);
        return false;
    }
    try {
        const { compress } = await import('@/lib/compression');
        const compressedContent = compress(newContent);
        const embeddingResult = await generateEmbeddingWithMetadata(newContent);

        const { error } = await supabase
            .from('memory_bank')
            .update({
                content: compressedContent,
                // Plain-text shadow for lexical FTS.
                content_search: newContent,
                ...buildEmbeddingColumnPatch(embeddingResult),
            })
            .eq('id', memoryId)
            .eq('user_id', userId);

        if (error) throw error;
        return true;
    } catch (error) {
        console.error('Error updating memory:', error);
        return false;
    }
}

// ─── Hybrid RRF Retrieval ─────────────────────────────────────────────────────

export interface HybridSearchOptions {
    /** Limit results to a specific "owner/repo". null = search all repos. */
    repoFilter?: string | null;
    /** Number of results to return (default 10). */
    limit?: number;
    /** RRF k constant — higher values smooth out rank differences (default 60). */
    k?: number;
}

/**
 * Hybrid code retrieval using Reciprocal Rank Fusion (RRF).
 *
 * Combines two retrieval lanes and fuses their ranks:
 *   - Vector lane:   cosine similarity search via 768-dim embeddings
 *   - Keyword lane:  Postgres full-text search (websearch_to_tsquery)
 *
 * RRF formula: score(d) = 1/(k + rank_vector) + 1/(k + rank_keyword)
 *
 * This ensures that exact identifier matches (e.g. "user_integrations") score
 * highly via keywords, while semantic matches (e.g. "save user data") score
 * highly via the vector lane, and documents strong in both rank best overall.
 *
 * Migration guard: if search_code_rrf is not yet deployed (the SQL migration
 * hasn't run), falls back transparently to the existing vector-only search.
 *
 * @param userId   Clerk user_id to scope results
 * @param query    Natural language or identifier query string
 * @param options  Optional repo filter, result limit, k constant
 */
export async function searchCodeHybrid(
    userId: string,
    query: string,
    options: HybridSearchOptions = {}
): Promise<Memory[]> {
    const { repoFilter = null, limit = 10, k = 60 } = options;

    try {
        // Generate the query embedding (same provider/dimension as stored vectors)
        const embeddingResult = await generateEmbeddingWithMetadata(query);
        const { safeDecompress } = await import('@/lib/compression');

        // Only the 768-dim lane is supported by search_code_rrf (Gemini embeddings).
        // Fall back to vector-only if a 3072-dim provider is active.
        if (embeddingResult.dimension !== 768) {
            console.warn('[HybridSearch] 3072-dim provider active — falling back to vector-only search');
            return searchMemories(userId, query, limit, 'github');
        }

        const { data, error } = await supabase.rpc('search_code_rrf', {
            p_user_id: userId,
            p_query_text: query,
            p_query_embedding: embeddingResult.vector,
            p_match_count: limit,
            p_k: k,
            p_repo_filter: repoFilter,
        });

        if (error) {
            // Migration not yet applied or RPC unavailable — degrade gracefully
            if (error.code === 'PGRST202' || error.message?.includes('search_code_rrf')) {
                console.warn('[HybridSearch] search_code_rrf RPC not found — falling back to vector-only');
                return searchMemories(userId, query, limit, 'github');
            }
            throw error;
        }

        console.info('[HybridSearch] RRF results', {
            count: data?.length ?? 0,
            repoFilter,
            provider: embeddingResult.provider,
        });

        return (data ?? []).map((item: any) => ({
            id: item.id,
            userId,
            content: safeDecompress(item.content),
            type: 'code_chunk' as MemoryType,
            metadata: {
                ...item.metadata,
                rrfScore: item.rrf_score,
                vecRank: item.vec_rank,
                kwRank: item.kw_rank,
            },
            similarity: item.rrf_score,
            createdAt: item.metadata?.indexedAt ?? new Date().toISOString(),
        }));

    } catch (error) {
        console.error('[HybridSearch] Error, falling back to vector-only:', error);
        return searchMemories(userId, query, limit, 'github');
    }
}

