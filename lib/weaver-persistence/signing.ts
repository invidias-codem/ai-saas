/**
 * Stable local signatures.
 *
 * local_signature is a SHA-256 digest over the canonical record contents
 * (Web Crypto API). It is an integrity marker, not an authentication credential:
 * it is never sent to a server and never derived from secrets.
 *
 * The WeaverSignatureV1 digest (cosmetic signature) is produced by the B2
 * signature engine (Wave 2). Until then this layer stores the placeholder
 * digest verbatim and never synthesizes one from keys or credentials.
 */

import type { StoredRecordV1, UnsignedStoredRecord } from './types';
import { canonicalJson } from './canonical';

function subtle(): SubtleCrypto {
  const crypto = globalThis.crypto;
  if (!crypto?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this environment');
  }
  return crypto.subtle;
}

export async function sha256Hex(input: string): Promise<string> {
  const hash = await subtle().digest('SHA-256', new TextEncoder().encode(input));
  const bytes = new Uint8Array(hash);
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function unsignedParts(record: UnsignedStoredRecord): string {
  return canonicalJson({
    record_version: record.record_version,
    personalization: record.personalization,
    display_name: record.display_name,
    feedback: record.feedback,
    updated_at: record.updated_at,
  });
}

export async function localSignature(record: UnsignedStoredRecord): Promise<string> {
  return sha256Hex(unsignedParts(record));
}

export async function signStoredRecord(record: UnsignedStoredRecord): Promise<StoredRecordV1> {
  return {
    ...record,
    local_signature: await localSignature(record),
  } as StoredRecordV1;
}

export async function verifyStoredRecord(record: StoredRecordV1): Promise<boolean> {
  try {
    const expected = await localSignature({
      record_version: record.record_version,
      personalization: record.personalization,
      display_name: record.display_name,
      feedback: record.feedback,
      updated_at: record.updated_at,
    });
    return expected === record.local_signature;
  } catch {
    return false;
  }
}
