/**
 * Portable personalization exchange — Weaver Personalization v1 (.weaver).
 *
 * Export contains only explicitly allowlisted public cosmetic parameters.
 * Imported files are untrusted: size limits, allowlisted fields, bounded
 * values, explicit preview before applying, no scripts/URLs/external assets.
 * No automated social posting or social account monitoring is implemented.
 */

import type {
  FeedbackConfiguration,
  ImportPreviewV1,
  PersonalizationV1,
  StoredRecordV1,
  UnsignedStoredRecord,
  WeaverPersonalizationExportV1,
} from './types';
import { canonicalJson } from './canonical';
import {
  validateExportV1,
  scanForUnsafeContent,
  validateStoredRecord,
  validatePersonalizationV1,
} from './validate';
import { signStoredRecord } from './signing';
import { PersonalizationStore } from './store';

export const WEAVER_FILE_EXTENSION = '.weaver';
export const WEAVER_MIME_TYPE = 'application/weaver-personalization+json';
export const MAX_IMPORT_BYTES = 256 * 1024;

/**
 * Map an internal record to the public export envelope. Only allowlisted
 * public cosmetic fields are included: account identifiers (user_id,
 * workspace_id) and all private/internal state are excluded by construction.
 */
export function personalizationToExport(
  record: StoredRecordV1,
): WeaverPersonalizationExportV1 {
  return {
    format: 'weaver-personalization/json',
    version: 1,
    signature_algorithm: record.personalization.signature.algorithm,
    display_name: record.display_name,
    seed: record.personalization.signature.params.seed,
    appearance: { ...record.personalization.theme },
    sound: { ...record.personalization.sound },
    motion: { ...record.personalization.pulse },
    feedback: { ...record.feedback },
    signature: { ...record.personalization.signature },
  };
}

export function exportToJson(exportData: WeaverPersonalizationExportV1): string {
  return canonicalJson(exportData);
}

export function exportToBlob(exportData: WeaverPersonalizationExportV1): Blob {
  return new Blob([exportToJson(exportData)], { type: WEAVER_MIME_TYPE });
}

export function exportFileName(personalization_id: string): string {
  return `weaver-personalization-${personalization_id}${WEAVER_FILE_EXTENSION}`;
}

/** File export: trigger a download of the .weaver file. */
export async function downloadExport(
  exportData: WeaverPersonalizationExportV1,
  fileName?: string,
): Promise<void> {
  if (typeof document === 'undefined') {
    throw new Error('file export requires a browser environment');
  }
  const safeName = exportData.display_name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'personalization';
  const name = fileName ?? `weaver-personalization-${safeName}${WEAVER_FILE_EXTENSION}`;
  const blob = exportToBlob(exportData);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/** Clipboard fallback: write the canonical export JSON to the clipboard. */
export async function copyExportToClipboard(exportData: WeaverPersonalizationExportV1): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    throw new Error('clipboard is unavailable in this environment');
  }
  await navigator.clipboard.writeText(exportToJson(exportData));
}

/**
 * Web Share API where supported; file download + clipboard fallbacks
 * otherwise. Never posts to social services or monitors social accounts.
 */
export async function shareExport(
  exportData: WeaverPersonalizationExportV1,
  opts: { fileName?: string; title?: string; text?: string } = {},
): Promise<{ shared: true } | { shared: false; fallback: 'download' | 'clipboard' }> {
  const fileName = opts.fileName ?? exportFileName('export');
  const blob = exportToBlob(exportData);
  const navigatorShare =
    typeof navigator !== 'undefined' && typeof (navigator as Navigator & { share?: unknown }).share === 'function';
  if (navigatorShare) {
    try {
      await (navigator as Navigator & { share: unknown }).share({
        files: [new File([blob], fileName, { type: WEAVER_MIME_TYPE })],
        title: opts.title ?? 'Weaver personalization',
        text: opts.text ?? fileName,
      });
      return { shared: true };
    } catch {
      // User canceled or share failed: fall through to fallbacks.
    }
  }
  await downloadExport(exportData, fileName);
  try {
    await copyExportToClipboard(exportData);
  } catch {
    // Clipboard may be unavailable; download alone still succeeds.
  }
  return { shared: false, fallback: 'download' };
}

export interface ImportFileResult {
  preview: ImportPreviewV1;
  arrayBuffer: ArrayBuffer;
}

/**
 * Import an untrusted .weaver file. Enforces size limit, strict allowlisted
 * schema, bounded values, and rejects scripts/URLs/external assets.
 * Returns a side-effect-free preview; nothing is stored until applyImport.
 */
export async function importFromFile(file: File): Promise<ImportFileResult> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error(`import exceeds size limit (${Math.floor(MAX_IMPORT_BYTES / 1024)} KB)`);
  }
  const arrayBuffer = await file.arrayBuffer();
  const text = new TextDecoder().decode(arrayBuffer);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('import is not valid JSON');
  }
  const validation = validateExportV1(json);
  const unsafe = scanForUnsafeContent(json);
  if (!validation.ok || unsafe.length > 0) {
    throw new Error(`rejected import: ${[...validation.errors, ...unsafe].join('; ')}`);
  }
  const exportData = json as WeaverPersonalizationExportV1;
  return { preview: buildPreview(exportData), arrayBuffer };
}

/**
 * Build a side-effect-free preview of what applying an import would update.
 */
export function buildPreview(
  exportData: WeaverPersonalizationExportV1,
): ImportPreviewV1 {
  return {
    export: exportData,
    wouldUpdate: {
      intent: true,
      theme: true,
      pulse: true,
      sound: true,
      feedback: true,
      displayName: true,
    },
    warnings: [],
  };
}

/**
 * Apply a previously previewed import to the local store. Explicit, one
 * record: the import becomes the current local personalization (no remote
 * merge, no social posting). The store signs and validates before writing.
 *
 * intent is not part of the public export, so imported records default to
 * 'neutral' (surface-default theme, moderate-low pulse).
 */
export async function applyImport(
  store: PersonalizationStore,
  preview: ImportPreviewV1,
  options: { personalization_id?: string; created_at?: string } = {},
): Promise<StoredRecordV1> {
  const export_ = preview.export;
  const now = new Date().toISOString();
  const personalization_id = options.personalization_id ?? crypto.randomUUID();
  const personalization: PersonalizationV1 = {
    schema_version: 1,
    personalization_id,
    intent: 'neutral',
    theme: export_.appearance,
    pulse: export_.motion,
    sound: export_.sound,
    signature: { ...export_.signature },
    created_at: options.created_at ?? now,
    updated_at: now,
  };
  const validation = validatePersonalizationV1(personalization);
  if (!validation.ok) {
    throw new Error(`import would produce an invalid record: ${validation.errors.join('; ')}`);
  }
  const unsigned: UnsignedStoredRecord = {
    record_version: 1,
    personalization,
    display_name: export_.display_name,
    feedback: export_.feedback,
    updated_at: now,
  };
  const preCheck = await signStoredRecord(unsigned);
  if (!validateStoredRecord(preCheck).ok) {
    throw new Error('imported record failed validation');
  }
  return store.put({ ...unsigned, personalization_id });
}
