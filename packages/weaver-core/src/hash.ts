/**
 * @weaver-core v1 — pure-SHA-256 hash primitive.
 *
 * Platform-independent: runs identically on PWA web, Node, and a future native
 * host. No Web Crypto / Node crypto dependency in core; adapters may supply
 * entropy (the seed), but hashing is self-contained so expression parity holds
 * across platforms for the same signature.
 */

const ADD = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);

function rotl(x: number, n: number): number { return (x << n) | (x >>> (32 - n)); }
function strToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xFF;
  return out;
}
function bytesToHex(bytes: Uint8Array): string {
  let h = '';
  for (let i = 0; i < bytes.length; i++) h += (bytes[i] >>> 4).toString(16) + (bytes[i] & 0xF).toString(16);
  return h;
}

/**
 * SHA-256 of a UTF-8 string. Deterministic on every platform.
 */
export function sha256(input: string | Uint8Array): Uint8Array {
  const msg = typeof input === 'string' ? strToBytes(input) : input;
  const bitLen = BigInt(msg.length) * 8n;
  const padded = new Uint8Array(msg.length + 1 + ((56 - ((msg.length + 1) % 64)) % 64) + 8);
  padded.set(msg, 0);
  padded[msg.length] = 0x80;
  const lenView = new DataView(padded.buffer, padded.byteOffset + padded.byteLength - 8, 8);
  lenView.setUint32(0, 0, false); // high 32 bits (length < 2^32 for our inputs)
  lenView.setUint32(4, Number(bitLen & 0xFFFFFFFFn), false);

  let h0 = ADD[0], h1 = ADD[1], h2 = ADD[2], h3 = ADD[3];
  let h4 = ADD[4], h5 = ADD[5], h6 = ADD[6], h7 = ADD[7];

  for (let blockStart = 0; blockStart < padded.length; blockStart += 64) {
    const w = new Uint32Array(64);
    for (let i = 0; i < 16; i++) {
      w[i] = (padded[blockStart + i * 4] << 24)
        | (padded[blockStart + i * 4 + 1] << 16)
        | (padded[blockStart + i * 4 + 2] << 8)
        | padded[blockStart + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotl(w[i - 15], 7) ^ rotl(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotl(w[i - 2], 17) ^ rotl(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, hh = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotl(e, 6) ^ rotl(e, 11) ^ rotl(e, 25);
      const ch = (e & f) ^ (~e & hh);
      const temp1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotl(a, 2) ^ rotl(a, 13) ^ rotl(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + hh) | 0;
  }

  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => view.setUint32(i * 4, v, false));
  return out;
}

export { bytesToHex };
