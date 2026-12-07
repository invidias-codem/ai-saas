/**
 * Weaver Personalization v1 — local persistence types.
 *
 * Mirrors the packages/weaver-core contract (PersonalizationV1,
 * WeaverSignatureV1, PersonalizationExportV1) for the local adapter layer.
 * Platform boundary: this layer knows nothing of auth sessions, storage
 * backends beyond IndexedDB, or network endpoints. Local storage never holds
 * authentication credentials, and public exports never hold account data.
 */

export type PersonalizationIntent = 'calm' | 'focus' | 'alert' | 'playful' | 'neutral';

export interface PersonalizationThemeV1 {
  accent: string; // #RRGGBB
  surface: string; // #RRGGBB
  text: string; // #RRGGBB
}

export interface PersonalizationPulseV1 {
  rate: number; // 0..1
  intensity: number; // 0..1
  color: string; // #RRGGBB
}

export interface PersonalizationSoundV1 {
  oscillator: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency_hz: number; // > 0
  duration_ms: number; // >= 0
  attack_ms: number; // >= 0
  decay_ms: number; // >= 0
  gain: number; // 0..1
}

export interface WeaverSignatureV1 {
  algorithm: 'weaver-sig/v1';
  params: { intent: string; seed: string; personalization_version: number };
  digest: string; // hex digest (placeholder until B2 signature engine lands)
  derived: { pulse: PersonalizationPulseV1; sound: PersonalizationSoundV1; theme: PersonalizationThemeV1 };
  test_vector_version: number; // >= 0
}

export interface PersonalizationV1 {
  schema_version: 1;
  personalization_id: string;
  intent: PersonalizationIntent;
  theme: PersonalizationThemeV1;
  pulse: PersonalizationPulseV1;
  sound: PersonalizationSoundV1;
  signature: WeaverSignatureV1;
  created_at: string; // RFC3339 UTC
  updated_at: string; // RFC3339 UTC
  seed?: string; // cosmetic signature seed (128-bit, separate from principal)
}

export interface FeedbackConfiguration {
  enabled: boolean;
  modes: string[]; // bounded cosmetic feedback modes, e.g. ['haptic','sound']
}

/**
 * Internal IndexedDB record. record_version is the local storage schema
 * version (independent of personalization schema_version). local_signature is
 * a SHA-256 integrity hash over the canonical record contents.
 */
export interface StoredRecordV1 {
  record_version: 1;
  personalization: PersonalizationV1;
  display_name: string; // public display name (export-only cosmetic label)
  feedback: FeedbackConfiguration;
  local_signature: string; // lowercase hex SHA-256
  updated_at: string; // RFC3339 UTC
}

/**
 * Public export envelope — Weaver Personalization v1 (.weaver).
 * Only explicitly allowlisted public cosmetic parameters may appear.
 * Excluded: account identifiers, auth tokens, device credentials, private
 * memory, conversation history, billing data, workspace permissions, API keys,
 * internal execution state.
 */
export interface WeaverPersonalizationExportV1 {
  format: 'weaver-personalization/json';
  version: 1; // format version
  signature_algorithm: 'weaver-sig/v1';
  display_name: string; // public display name
  seed: string; // cosmetic signature seed
  appearance: PersonalizationThemeV1; // appearance configuration
  sound: PersonalizationSoundV1; // sound preferences
  motion: PersonalizationPulseV1; // motion configuration (pulse)
  feedback: FeedbackConfiguration; // feedback configuration
  signature: WeaverSignatureV1; // signature algorithm version + digest
}

export interface ImportPreviewV1 {
  export: WeaverPersonalizationExportV1;
  wouldUpdate: {
    intent: boolean;
    theme: boolean;
    pulse: boolean;
    sound: boolean;
    feedback: boolean;
    displayName: boolean;
  };
  warnings: string[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export const PERSISTENCE_DB_NAME = 'weaver-personalization';
export const PERSISTENCE_STORE = 'personalizations';
export const DB_VERSION = 1;
export const RECORD_VERSION = 1;
export const EXPORT_FORMAT_VERSION = 1;
export const MAX_IMPORT_BYTES = 256 * 1024;
export const WEAVER_FILE_EXTENSION = '.weaver';
export const WEAVER_MIME_TYPE = 'application/weaver-personalization+json';

export interface UnsignedStoredRecord {
  record_version: StoredRecordV1['record_version'];
  personalization: StoredRecordV1['personalization'];
  display_name: string;
  feedback: FeedbackConfiguration;
  updated_at: string;
}
