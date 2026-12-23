// Negotiated, server-owned framing. Provider prose is always JSON-escaped data.
export const REPRINT_HEADER = 'X-Weaver-Stream-Protocol';
export const REPRINT_PROTOCOL = 'reprint-v1';

export type ReprintFrame =
  | { kind: 'delta'; text: string }
  | { kind: 'reset' }
  | { kind: 'terminal'; status: 'completed' | 'interrupted' };

export function encodeReprintFrame(frame: ReprintFrame): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(frame) + '\n');
}

/** Strict incremental decoding, including split UTF-8 and control frames. */
export class ReprintDecoder {
  private decoder = new TextDecoder('utf-8', { fatal: true });
  private pending = '';
  private resetSeen = false;
  private terminal: 'completed' | 'interrupted' | undefined;

  push(bytes: Uint8Array): ReprintFrame[] {
    this.pending += this.decoder.decode(bytes, { stream: true });
    const lines = this.pending.split('\n');
    this.pending = lines.pop()!;
    return lines.map(line => {
      if (this.terminal) throw new Error('Data after reprint terminal');
      const frame = JSON.parse(line) as ReprintFrame;
      if (!frame || typeof frame !== 'object') throw new Error('Invalid reprint frame');
      if (frame.kind === 'delta' && typeof frame.text === 'string') return frame;
      if (frame.kind === 'reset' && !this.resetSeen) {
        this.resetSeen = true;
        return frame;
      }
      if (frame.kind === 'terminal' && (frame.status === 'completed' || frame.status === 'interrupted')) {
        this.terminal = frame.status;
        return frame;
      }
      throw new Error('Invalid reprint frame');
    });
  }

  finish(): 'completed' | 'interrupted' {
    if (this.decoder.decode() || this.pending || !this.terminal) {
      throw new Error('Incomplete reprint response');
    }
    return this.terminal;
  }
}

/** The authorized scope is established by the server, never by the header. */
export function permitsAutomaticReprint(input: {
  enabled: boolean;
  authorized: boolean;
  negotiated: boolean;
  resolvedMode: string;
  effectiveMode: string;
  executionMode: string;
  hasAttachments: boolean;
  explicitMemoryWrite: boolean;
}): boolean {
  return input.enabled && input.authorized && input.negotiated
    && input.resolvedMode === input.effectiveMode
    && (input.effectiveMode === 'fast' || input.effectiveMode === 'quality')
    && ['respond', 'retrieve_then_respond'].includes(input.executionMode)
    && !input.hasAttachments && !input.explicitMemoryWrite;
}
