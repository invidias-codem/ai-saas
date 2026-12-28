import { addAbortSignal } from "node:stream";
import { GEMINI_FALLBACK, GEMINI_FAST } from '../weaverModels';
import { verifyGeminiAccess } from './geminiAccess';
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ChatMessage, CompletionOptions, LLMProvider, StreamResult } from "../types";
import { sanitizeHistory } from "@/lib/gemini";
import { logger } from "@/lib/logger";
import { getStorageClient, getStorageProjectId } from '@/lib/gcp/storage';
import { MAX_CHAT_IMAGE_BYTES } from '@/lib/types/attachments';
import { replyProtocol } from './replyProtocol';

// Lazy initialisation — validate at first use, not at module load.
// Module-level throws break integration tests that import routes without setting env vars.
// The key is validated inside getGenAI() before any network call is made.
let _genAI: GoogleGenerativeAI | null = null;
function getGenAI(apiKeyOverride?: string): GoogleGenerativeAI {
  if (apiKeyOverride) {
    return new GoogleGenerativeAI(apiKeyOverride);
  }
  if (!_genAI) {
    if (!process.env.GOOGLE_API_KEY) {
      throw new Error('[GeminiProvider] GOOGLE_API_KEY is not set. Set it in your environment before starting.');
    }
    _genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY);
  }
  return _genAI;
}

const DEFAULT_MODEL = GEMINI_FALLBACK;
export const AGENTIC_MODEL = GEMINI_FALLBACK;

export class GeminiProvider implements LLMProvider {
    id = "gemini";
    name = "Google Gemini";

    constructor(private readonly apiKey?: string, private readonly verifyAccess = false) {}

    async generateStream(
        messages: ChatMessage[],
        systemInstruction?: string,
        options: CompletionOptions = {}
    ): Promise<StreamResult> {
        const started = Date.now();
        const modelId = options.model || DEFAULT_MODEL;

        logger.debug(`[Gemini] Generating with model: ${modelId}, messages: ${messages.length}`);

        if (this.verifyAccess) {
            if (!this.apiKey || (modelId !== GEMINI_FALLBACK && modelId !== GEMINI_FAST)) throw new Error('Gemini is unavailable');
            await verifyGeminiAccess(this.apiKey, options.signal, modelId);
            logger.info('[Gemini] Model metadata verified', { model: modelId });
        }
        // Convert internal message format to Gemini format
        const history = [];
        for (const msg of messages) {
            const parts: any[] = [];
            let textToProcess = msg.text;

            // Extract thought signatures (linear scan, no regex backtracking)
            const marker = '<thought_signature>';
            const endMarker = '</thought_signature>';
            let searchFrom = 0;

            while (searchFrom < textToProcess.length) {
              const startIdx = textToProcess.indexOf(marker, searchFrom);
              if (startIdx === -1) break;
              const endIdx = textToProcess.indexOf(endMarker, startIdx + marker.length);
              if (endIdx === -1) break;

              const signature = textToProcess.slice(startIdx + marker.length, endIdx).trim();
              if (signature) parts.push({ thoughtSignature: signature });

              searchFrom = endIdx + endMarker.length;
            }

            let remainingText = textToProcess
              .split(marker)
              .flatMap((segment) => segment.split(endMarker))
              .join('')
              .trim();
            if (remainingText) {
                parts.push({ text: remainingText });
            } else if (parts.length === 0) {
                parts.push({ text: "" });
            }

            if (msg.attachments) {
                for (const att of msg.attachments) {
                    if (att.fileUri && att.fileUri.startsWith('gs://')) {
                        // AI Studio doesn't accept gs:// URIs natively, so we fetch and inline it
                        const storage = getStorageClient();
                        const projectId = getStorageProjectId();
                        const bucketName = `genie-uploads-${projectId}`;
                        const filePath = att.fileUri.replace(`gs://${bucketName}/`, '');
                        const unsupportedMimeTypes = [
                            'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                            'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                            'application/vnd.apple.pages', 'application/vnd.apple.numbers', 'application/vnd.apple.keynote',
                            'application/rtf', 'text/rtf', 'text/vcard'
                        ];

                        if (unsupportedMimeTypes.includes(att.mimeType)) {
                            parts.push({
                                text: `\n[Attached Document: ${att.name || 'file'}] (Binary format not natively supported by this model. To analyze, convert to PDF or extract text first.)\n`
                            });
                        } else {
                            try {
                                const file = storage.bucket(bucketName).file(filePath);
                                let fileContents: Buffer;
                                if (att.mimeType.startsWith('image/')) {
                                    const source = file.createReadStream({ start: 0, end: MAX_CHAT_IMAGE_BYTES, validation: false });
                                    if (options.signal) addAbortSignal(options.signal, source);
                                    const chunks: Buffer[] = [];
                                    let size = 0;
                                    for await (const chunk of source) {
                                        size += chunk.length;
                                        if (size > MAX_CHAT_IMAGE_BYTES) throw new Error('The attachment exceeds the image size limit.');
                                        chunks.push(chunk);
                                    }
                                    if (!size) throw new Error('The attached image is empty.');
                                    fileContents = Buffer.concat(chunks, size);
                                } else {
                                    [fileContents] = await file.download();
                                }
                                parts.push({
                                    inlineData: {
                                        mimeType: att.mimeType,
                                        data: fileContents.toString('base64')
                                    }
                                });
                            } catch (e) {
                                if (att.mimeType.startsWith('image/')) {
                                    throw new Error('The attached image could not be retrieved.', { cause: e });
                                }
                                logger.error('[Gemini] Failed to download GCS attachment', e);
                            }
                        }
                    } else if (att.base64Data) {
                        parts.push({
                            inlineData: {
                                mimeType: att.mimeType,
                                data: att.base64Data
                            }
                        });
                    }
                }
            }
            history.push({
                role: (msg.role === 'assistant' || msg.role === 'model' || msg.role === 'bot') ? 'model' : 'user',
                parts
            });
        }

        // Handle System Instruction (Gemini supports it natively or via prepend)
        // For agentic, we might need to be explicit
        // But verify sanitizeHistory handles prepending if needed

        // We need to pop the last message as the "prompt"
        const lastMessage = history.pop();
        if (!lastMessage || lastMessage.role !== 'user') {
            throw new Error("Gemini requires the last message to be from the user.");
        }

        const model = getGenAI(this.apiKey).getGenerativeModel({
            model: modelId,
            systemInstruction: systemInstruction ? {
                role: 'user',
                parts: [{ text: systemInstruction }]
            } : undefined
        });

        const { sanitizedHistory, prependToPrompt } = sanitizeHistory(history);

        let textPartIndex = lastMessage.parts.findIndex((p: any) => p.text !== undefined);
        if (textPartIndex === -1) {
            lastMessage.parts.unshift({ text: "" });
            textPartIndex = 0;
        }
        let promptText = lastMessage.parts[textPartIndex].text;
        if (prependToPrompt) {
            promptText = prependToPrompt + "\n\n" + promptText;
        }
        lastMessage.parts[textPartIndex].text = promptText;

        const chat = model.startChat({
            history: sanitizedHistory,
            generationConfig: {
                maxOutputTokens: options.maxTokens,
                // Both routes omit deprecated sampling fields. Only Flash-Lite
                // supports minimal thinking for everyday text.
                ...(modelId === GEMINI_FALLBACK || modelId === GEMINI_FAST
                    ? { thinkingConfig: { thinkingLevel: options.enableThinking ? 'MEDIUM'
                        : modelId === GEMINI_FAST ? 'MINIMAL' : 'LOW' } }
                    : { temperature: options.temperature ?? 0.7, topP: options.topP, topK: options.topK }),
                ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
            }
        });

        options.signal?.throwIfAborted();
        const result = await chat.sendMessageStream(lastMessage.parts, { signal: options.signal });
        logger.info('[Gemini] Stream opened', { model: modelId, elapsedMs: Date.now() - started });
        // The SDK also aggregates an independent promise which rejects on malformed SSE.
        void result.response?.catch(() => {});
        const reply = replyProtocol(this.id, modelId, started, options.maxTokens);
        const { completion } = reply;
        let capturedSignature: string | null = null;
        let resolveSignature!: (v: string | null) => void;
        const thoughtSignaturePromise = new Promise<string | null>(r => { resolveSignature = r; });

        const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
                try {
                    for await (const chunk of result.stream) {
                        const candidate = chunk.candidates?.[0];
                        const parts = candidate?.content?.parts;
                        if (parts) {
                            for (const part of parts) {
                                if ((part as any).thoughtSignature) capturedSignature = (part as any).thoughtSignature;
                                if (!(part as any).thought) reply.text(part.text, controller);
                            }
                        } else if (typeof chunk.text === 'function') {
                            reply.text(chunk.text(), controller);
                        }
                        reply.stop(candidate?.finishReason, 'STOP');
                    }
                    reply.end(controller);
                } catch {
                    reply.end(controller, 'stream_interrupted');
                } finally {
                    resolveSignature(completion.status === 'completed' ? capturedSignature : null);
                }
            },
            cancel() {
                reply.end(undefined, 'cancelled');
                resolveSignature(null);
            },
        });

        return {
            stream,
            completion,
            debug: { model: modelId },
            thoughtSignaturePromise,
        };
    }
}
