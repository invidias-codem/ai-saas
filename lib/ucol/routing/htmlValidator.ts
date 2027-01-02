// lib/ucol/routing/htmlValidator.ts
// Pure, dependency-free HTML validation. Testable without API keys, mocks,
// or Node built-ins. Used by the HTML generation pipeline (Slice B.1).
//
// Validation tiers (sequential, never conflated):
//   isCompleteHtml    — structural: doctype/html/head/body/close
//   isFullyOffline    — no external script/link/iframe dependencies
//   extractHtml       — strip markdown fences, return raw HTML
//   verifyByteSize    — compare content length to expected byte count

/** A complete HTML document needs doctype, <html>, <head>, <body>, </html>. */
export function isCompleteHtml(html: string): boolean {
  if (typeof html !== 'string' || !html || html.length >= 500_000) return false;
  const trimmed = html.trim();
  if (!/^<!doctype\s+html\s*>/i.test(trimmed) || !/<\/html\s*>$/i.test(trimmed)) return false;
  // Check the major document boundaries in order without nested lookaheads.
  let remaining = trimmed;
  for (const token of [/<html\b[^>]*>/i, /<head\b[^>]*>/i, /<\/head\s*>/i,
    /<body\b[^>]*>/i, /<\/body\s*>/i, /<\/html\s*>/i]) {
    const match = token.exec(remaining);
    if (!match) return false;
    remaining = remaining.slice(match.index + match[0].length);
  }
  return true;
}

/** Static screen only. Network isolation requires a separate runtime. */
export function isFullyOffline(html: string): boolean {
  if (!isCompleteHtml(html)) return false;
  if (/<(?:img|video|audio|source|embed|object|base|iframe)\b|@import\b|url\s*\(|\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\s*\(/i.test(html)) return false;
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) return false;
  if (/<link\b[^>]*\bhref\s*=/i.test(html)) return false;
  return true;
}

/** Strip markdown fences (```html ... ```) and return raw HTML. */
export function extractHtml(input: string): string {
  if (!input) return '';
  const fenceMatch = input.match(/^```(?:html)?\s*\n([\s\S]*?)\n```\s*$/);
  if (fenceMatch) return fenceMatch[1].trim();
  return input.trim();
}

/** Compare actual content byte length to expected size. Byte-length only —
 *  not cryptographic byte-exact verification. See Phase D for digest comparison. */
export function verifyByteSize(html: string, expectedBytes: number): boolean {
  const encoder = new TextEncoder();
  return encoder.encode(html).length === expectedBytes;
}
