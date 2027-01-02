// __tests__/weaver-genesis/htmlGeneration.test.ts
// Deterministic tests for the HTML generation pipeline (Slice B.1).
// No API keys, no real inference — pure logic validation.

import {
  isCompleteHtml,
  isFullyOffline,
  extractHtml,
  verifyByteSize,
} from '@/lib/ucol/routing/htmlValidator';

jest.mock('@/lib/ucol/prompts/nimChat', () => ({
  nimChat: jest.fn(),
}));

import { contentDigest } from '@/lib/ucol/routing/htmlGenerator';

describe('HTML structural validation', () => {
  it('accepts a complete, valid HTML document', () => {
    const html = '<!DOCTYPE html><html><head><title>T</title></head><body><h1>Hi</h1></body></html>';
    expect(isCompleteHtml(html)).toBe(true);
  });

  it('rejects HTML without doctype or <html open', () => {
    expect(isCompleteHtml('<head></head><body></body>')).toBe(false);
  });

  it('rejects HTML without <head>', () => {
    expect(isCompleteHtml('<!DOCTYPE html><html><body></body></html>')).toBe(false);
  });

  it('rejects HTML without <body>', () => {
    expect(isCompleteHtml('<!DOCTYPE html><html><head></head></html>')).toBe(false);
  });

  it('rejects HTML without closing </html>', () => {
    expect(isCompleteHtml('<!DOCTYPE html><html><head></head><body>hi')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isCompleteHtml('')).toBe(false);
  });
});

describe('HTML offline validation', () => {
  it('accepts HTML with no external dependencies', () => {
    const html = '<!DOCTYPE html><html><head></head><body><script>console.log(1)</script></body></html>';
    expect(isFullyOffline(html)).toBe(true);
  });

  it('rejects external script src', () => {
    const html = '<!DOCTYPE html><html><head></head><body><script src="https://example.com/app.js"></script></body></html>';
    expect(isFullyOffline(html)).toBe(false);
  });

  it('rejects external stylesheet', () => {
    const html = '<!DOCTYPE html><html><head><link href="https://example.com/style.css" rel="stylesheet"></head><body></body></html>';
    expect(isFullyOffline(html)).toBe(false);
  });

  it('rejects external iframe src', () => {
    const html = '<!DOCTYPE html><html><head></head><body><iframe src="https://example.com"></iframe></body></html>';
    expect(isFullyOffline(html)).toBe(false);
  });
});

describe('HTML extraction', () => {
  it('strips markdown fences', () => {
    const input = '```html\n<!DOCTYPE html><html><head></head><body><p>test</p></body></html>\n```';
    expect(extractHtml(input)).toBe('<!DOCTYPE html><html><head></head><body><p>test</p></body></html>');
  });

  it('leaves plain HTML unchanged', () => {
    const html = '<!DOCTYPE html><html><head></head><body></body></html>';
    expect(extractHtml(html)).toBe(html);
  });
});

describe('Byte-size verification', () => {
  it('matches when sizes are equal', () => {
    const html = '<!DOCTYPE html><html><head></head><body></body></html>';
    const size = new TextEncoder().encode(html).length;
    expect(verifyByteSize(html, size)).toBe(true);
  });

  it('rejects when sizes differ', () => {
    const html = '<!DOCTYPE html><html><head></head><body></body></html>';
    expect(verifyByteSize(html, 0)).toBe(false);
    expect(verifyByteSize(html, 99999)).toBe(false);
  });
});

describe('Content digest (SHA-256)', () => {
  it('produces a 64-char hex digest', () => {
    const d = contentDigest('hello');
    expect(/^[0-9a-f]{64}$/.test(d)).toBe(true);
  });

  it('is deterministic', () => {
    expect(contentDigest('hello')).toBe(contentDigest('hello'));
  });

  it('differs for different inputs', () => {
    expect(contentDigest('hello')).not.toBe(contentDigest('world'));
  });

  it('is sensitive to small changes', () => {
    expect(contentDigest('abc')).not.toBe(contentDigest('abd'));
  });
});

test('malformed or network-dependent output never becomes a successful placeholder', async () => {
  const { nimChat } = await import('@/lib/ucol/prompts/nimChat');
  const { generateHtml } = await import('@/lib/ucol/routing/htmlGenerator');
  const source = '<!DOCTYPE html><html><head><title>Test document</title></head><body><h1>Hello — offline 🌍</h1></body></html>';
  for (const text of ['truncated', source.replace('</body>', ''), source.replace('</body>', '<img src="https://example.test"></body>')]) {
    (nimChat as jest.Mock).mockResolvedValueOnce({ text, model: 'fixture' });
    await expect(generateHtml('local demo')).rejects.toThrow('structural checks');
  }
  (nimChat as jest.Mock).mockResolvedValueOnce({ text: source, model: 'fixture' });
  const output = await generateHtml('local demo');
  expect(output.verification).toMatchObject({
    state: 'structurally_validated', bytes: Buffer.byteLength(source), digest: contentDigest(source),
  });
  expect(output.html).toEqual(source);
});
