/**
 * Weaver personalization persistence — public API.
 *
 * Local-first personalization store (IndexedDB via idb) plus portable
 * .weaver export/import. Default store opens IndexedDB lazily on first use.
 */

import type {
  FeedbackConfiguration,
  ImportPreviewV1,
  PersonalizationIntent,
  PersonalizationPulseV1,
  PersonalizationSoundV1,
  PersonalizationThemeV1,
  PersonalizationV1,
  StoredRecordV1,
  UnsignedStoredRecord,
  ValidationResult,
  WeaverPersonalizationExportV1,
  WeaverSignatureV1,
} from './types';
import { validateStoredRecord, validateExportV1, validatePersonalizationV1, scanForUnsafeContent } from './validate';
import { signStoredRecord, verifyStoredRecord, localSignature } from './signing';
import { canonicalJson } from './canonical';
import { PersonalizationStore, createPersonalizationStore, personalizationStore } from './store';
import {
  personalizationToExport,
  exportToJson,
  exportToBlob,
  exportFileName,
  downloadExport,
  copyExportToClipboard,
  shareExport,
  importFromFile,
  buildPreview,
  applyImport,
  ImportFileResult,
  MAX_IMPORT_BYTES,
  WEAVER_FILE_EXTENSION,
  WEAVER_MIME_TYPE,
} from './exchange';

export {
  PersonalizationStore,
  createPersonalizationStore,
  personalizationStore,
  // types
  type StoredRecordV1,
  type PersonalizationV1,
  type WeaverPersonalizationExportV1,
  type WeaverSignatureV1,
  type PersonalizationThemeV1,
  type PersonalizationPulseV1,
  type PersonalizationSoundV1,
  type PersonalizationIntent,
  type FeedbackConfiguration,
  type UnsignedStoredRecord,
  type ImportPreviewV1,
  type ImportFileResult,
  type ValidationResult,
  // constants
  MAX_IMPORT_BYTES,
  WEAVER_FILE_EXTENSION,
  WEAVER_MIME_TYPE,
  // validation
  validateStoredRecord,
  validateExportV1,
  validatePersonalizationV1,
  scanForUnsafeContent,
  canonicalJson,
  // signing
  signStoredRecord,
  verifyStoredRecord,
  localSignature,
  // exchange
  personalizationToExport,
  exportToJson,
  exportToBlob,
  exportFileName,
  downloadExport,
  copyExportToClipboard,
  shareExport,
  importFromFile,
  buildPreview,
  applyImport,
};
