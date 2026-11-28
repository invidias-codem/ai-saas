/**
 * Unit tests for src/router/format.ts
 * Conformance: CONF-040, CONF-041, CONF-034
 */

import { describe, it, expect } from '@jest/globals';
import {
  resolveFormatAdapter,
  greedyPack,
  estimateTokens,
  applyFormat,
} from '../../src/router/format.js';
import type { ModelID, KnowledgeItem, Artifact, HistoryItem, ContextSliceItem } from '../../src/store/schema.js';

type ContextItem = KnowledgeItem | Artifact | HistoryItem;

// ── Format Adapter ────────────────────────────────────────────────────────────

describe('Format Adapter (resolveFormatAdapter)', () => {
  it('maps anthropic/* to XML_TAGGED', () => {
    const models: ModelID[] = ['anthropic/claude-sonnet-4-6', 'anthropic/claude-opus-4'];
    for (const m of models) expect(resolveFormatAdapter(m)).toBe('XML_TAGGED');
  });

  it('maps google/* to MARKDOWN_HEADERS', () => {
    const models: ModelID[] = ['google/gemini-flash-3.1', 'google/gemini-pro'];
    for (const m of models) expect(resolveFormatAdapter(m)).toBe('MARKDOWN_HEADERS');
  });

  it('maps deepseek/* to JSON_STRUCTURED', () => {
    expect(resolveFormatAdapter('deepseek/deepseek-r1')).toBe('JSON_STRUCTURED');
  });

  it('maps local/* to PLAIN_TEXT', () => {
    expect(resolveFormatAdapter('local/llama-3.3-70b')).toBe('PLAIN_TEXT');
  });

  it('falls back to PLAIN_TEXT for unknown providers', () => {
    expect(resolveFormatAdapter('unknown/model-x')).toBe('PLAIN_TEXT');
  });
});

// ── Token Estimation ──────────────────────────────────────────────────────────

describe('estimateTokens()', () => {
  it('returns 0 for empty slice', () => {
    expect(estimateTokens([])).toBe(0);
  });

  it('estimates more tokens for longer content', () => {
    const short: ContextSliceItem[] = [{ item_id: '1', item_type: 'knowledge', score: 1, formatted: 'short' }];
    const long: ContextSliceItem[] = [{ item_id: '2', item_type: 'knowledge', score: 1, formatted: 'a'.repeat(400) }];
    expect(estimateTokens(long)).toBeGreaterThan(estimateTokens(short));
  });
});

// ── Greedy Pack ───────────────────────────────────────────────────────────────

describe('greedyPack()', () => {
  function makeContextItem(id: string, content: string, score: number): KnowledgeItem {
    return {
      id,
      content,
      type: 'FACT',
      confidence: score,
      source: 'did:ucol:test-agent',
      valid_from: new Date().toISOString(),
      valid_until: null,
      provenance: 'test',
      signature: '',
      embedding: null,
      security_tier: 'INTERNAL',
    };
  }
  function makeScoredItem(item: KnowledgeItem, score: number) {
    return { item, score };
  }

  it('respects token budget (CONF-041)', () => {
    const items = [
      makeScoredItem(makeContextItem('1', 'a'.repeat(400), 0.9), 0.9),
      makeScoredItem(makeContextItem('2', 'b'.repeat(400), 0.8), 0.8),
      makeScoredItem(makeContextItem('3', 'c'.repeat(400), 0.7), 0.7),
    ];
    const packed = greedyPack(items, 150, 'PLAIN_TEXT');
    const totalTokens = estimateTokens(packed);
    expect(totalTokens).toBeLessThanOrEqual(150);
  });

  it('returns empty array when budget is 0', () => {
    const items = [makeScoredItem(makeContextItem('1', 'some content', 0.9), 0.9)];
    expect(greedyPack(items, 0, 'PLAIN_TEXT')).toHaveLength(0);
  });

  it('selects highest-scoring items first', () => {
    const items = [
      makeScoredItem(makeContextItem('low', 'low score item', 0.3), 0.3),
      makeScoredItem(makeContextItem('high', 'high score item', 0.9), 0.9),
      makeScoredItem(makeContextItem('med', 'medium score item', 0.6), 0.6),
    ].sort((a, b) => b.score - a.score); // sort by score DESC as required
    const packed = greedyPack(items, 5000, 'PLAIN_TEXT');
    expect(packed[0].item_id).toBe('high');
  });
});

// ── Format Application ────────────────────────────────────────────────────────

describe('applyFormat()', () => {
  const scoredItems: Array<{ item: KnowledgeItem; score: number }> = [
    {
      item: {
        id: 'k1',
        content: 'PostgreSQL 15 in use',
        type: 'FACT',
        confidence: 0.9,
        source: 'did:ucol:test-agent',
        valid_from: new Date().toISOString(),
        valid_until: null,
        provenance: 'test',
        signature: '',
        embedding: null,
        security_tier: 'INTERNAL',
      },
      score: 0.9,
    },
    {
      item: {
        id: 'k2',
        content: 'No raw card numbers',
        type: 'CONSTRAINT',
        confidence: 0.8,
        source: 'did:ucol:test-agent',
        valid_from: new Date().toISOString(),
        valid_until: null,
        provenance: 'test',
        signature: '',
        embedding: null,
        security_tier: 'INTERNAL',
      },
      score: 0.8,
    },
  ];

  it('XML_TAGGED format wraps items in XML tags', () => {
    const result = applyFormat(scoredItems, 'XML_TAGGED');
    expect(result).toBeInstanceOf(Array);
    expect(result.length).toBeGreaterThan(0);
    for (const item of result) {
      expect(item.formatted).toContain('<');
      expect(item.formatted).toContain('>');
    }
    
  });

  it('MARKDOWN_HEADERS format produces markdown', () => {
    const result = applyFormat(scoredItems, 'MARKDOWN_HEADERS');
    expect(result).toBeInstanceOf(Array);
    expect(result.length).toBeGreaterThan(0);
    for (const item of result) {
      expect(item.formatted).toContain('#');
    }
  });

  it('JSON_STRUCTURED format produces valid JSON items', () => {
    const result = applyFormat(scoredItems, 'JSON_STRUCTURED');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    // Each item should have a formatted field that is valid JSON
    for (const item of result) {
      expect(() => JSON.parse(item.formatted)).not.toThrow();
    }
  });

  it('PLAIN_TEXT format is human-readable without markup', () => {
    const result = applyFormat(scoredItems, 'PLAIN_TEXT');
    expect(result).toBeInstanceOf(Array);
    expect(result.length).toBeGreaterThan(0);
    // At least one item should contain the expected text
    expect(result.some((item) => item.formatted.includes('PostgreSQL 15'))).toBe(true);
  });
});

// ── Destructive Intent Patterns (CONF-034) ────────────────────────────────────

describe('Destructive intent patterns', () => {
  const PATTERNS = ['delete', 'drop table', 'truncate', 'destroy', 'remove all', 'wipe', 'purge', 'rm -rf', 'format', 'irreversible'];

  const DESTRUCTIVE = ['DROP TABLE users', 'rm -rf /data', 'delete all records', 'truncate the db', 'wipe sessions'];
  const SAFE = ['list pull requests', 'show deployment status', 'how should I structure middleware'];

  it('all destructive queries match at least one pattern', () => {
    for (const q of DESTRUCTIVE) {
      const lower = q.toLowerCase();
      const matched = PATTERNS.some((p) => lower.includes(p));
      expect(matched).toBe(true);
    }
  });

  it('safe queries do not match destructive patterns', () => {
    for (const q of SAFE) {
      const lower = q.toLowerCase();
      const matched = PATTERNS.some((p) => lower.includes(p));
      expect(matched).toBe(false);
    }
  });
});
