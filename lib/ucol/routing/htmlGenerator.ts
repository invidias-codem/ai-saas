// lib/ucol/routing/htmlGenerator.ts
// Generates a single, complete, standalone HTML file for the html format.
// Reuses the existing NVIDIA NIM chat completion path (nimChat) — no new
// provider, no new dependency, no parallel coordinator.
//
// Static qualification only. Do not infer offline behavior or execution from a digest.
//
// Verification states (sequential, never conflated):
//   generated        — model produced output
//   structurally_validated  — doctype/html/head/body/close, no external deps
//   runtime_tested       — executed in isolated preview, passed functional checks
//   verified             — byte-exact download matches generated content
//   delivered            — persisted to conversation, downloadable, renderable
//
// Structural and byte-size checks alone must never establish runtime
// verification. Runtime testing requires isolated preview execution (Phase D).

import { createHash } from 'node:crypto';
import { nimChat } from '@/lib/ucol/prompts/nimChat';
import {
  isCompleteHtml,
  isFullyOffline,
  extractHtml,
} from '@/lib/ucol/routing/htmlValidator';

const HTML_SYSTEM_PROMPT = `You are an expert web developer. Generate a single, complete, standalone HTML file.

RULES:
- Output ONLY the HTML file content, starting with <!DOCTYPE html>
- Include all CSS in <style> tags and all JavaScript in <script> tags
- No external dependencies, no network requests, works fully offline
- Include a mock API simulation for any data needs (fetch-like, local storage)
- Make it functional and interactive, not just a static page
- No markdown fences, no explanation text, no text before or after the HTML
- The file must be valid HTML5 and render correctly in a browser`;

export type HtmlVerificationState =
  | 'generated'
  | 'structurally_validated'
  | 'runtime_tested'
  | 'verified'
  | 'delivered';

export interface HtmlVerification {
  state: HtmlVerificationState;
  ok: boolean;
  checks: Record<string, boolean>;
  bytes: number;
  generationMs: number;
  digest: string;
}

export interface HtmlResult {
  html: string;
  model: string;
  verification: HtmlVerification;
}

/** Content fingerprint of HTML content for revision identity (SHA-256). */
export function contentDigest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export async function generateHtml(prompt: string): Promise<HtmlResult> {
  const started = Date.now();
  const result = await nimChat(HTML_SYSTEM_PROMPT, `Generate a complete HTML file for: ${prompt}`);
  const generationMs = Date.now() - started;

  const html = extractHtml(result.text);
  const bytes = new TextEncoder().encode(html).length;
  // This is a structural screen only. Never substitute a shell or execute
  // generated output in the application origin.
  const checks = {
    complete_structure: isCompleteHtml(html),
    static_dependencies_clear: isFullyOffline(html),
    byte_size_reasonable: bytes > 100 && bytes < 500_000,
  };
  if (!Object.values(checks).every(Boolean)) throw new Error('HTML failed structural checks');
  const verification: HtmlVerification = {
    state: 'structurally_validated', ok: true, checks, bytes,
    generationMs, digest: contentDigest(html),
  };
  return { html, model: result.model, verification };
}
