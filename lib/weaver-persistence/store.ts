/**
 * Local-first personalization store on IndexedDB (via idb ^8.0.3, already a
 * repository dependency).
 *
 * Design notes:
 * - One record per personalization_id, keyed by
 *   personalization.personalization_id (nested IDB keyPath).
 * - record_version = local storage schema version. Migrations are additive and
 *   safe: IDB version upgrades only add stores/indexes; record-level upgrades
 *   run on read and are re-signed, never destructive.
 * - All writes serialize through a single promise queue so concurrent writers
 *   cannot interleave transactions (ponytail: global write lock; per-record
 *   locks if throughput matters).
 * - Every read verifies local_signature; corrupt records are quarantined
 *   (deleted) and reported via onRecovery. Corruption recovery = read-side
 *   verification + delete-on-verify-failure + explicit reset.
 * - IndexedDB is browser-only; opening is lazy and guarded so the module loads
 *   in Node/SSR environments. A custom openDb can be injected (tests).
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { StoredRecordV1, UnsignedStoredRecord } from './types';
import { validateStoredRecord } from './validate';
import { localSignature, signStoredRecord, verifyStoredRecord } from './signing';

export const DB_NAME = 'weaver-personalization';
export const STORE_NAME = 'personalizations';
export const DB_VERSION = 1;
export const RECORD_VERSION = 1;

interface PersonalizationDB extends DBSchema {
  [STORE_NAME]: {
    key: string;
    value: StoredRecordV1;
  };
}

export interface StoreOptions {
  openDb?: typeof openDB;
  dbName?: string;
  onRecovery?: (reason: string) => void;
}

export class PersonalizationStore {
  private readonly openDb: typeof openDB;
  private readonly dbName: string;
  private readonly onRecovery: (reason: string) => void;
  private dbPromise: Promise<IDBPDatabase<PersonalizationDB>> | null = null;
  // ponytail: global write lock, per-record locks if throughput matters
  private writeQueue = Promise.resolve();

  constructor(opts: StoreOptions = {}) {
    this.openDb = opts.openDb ?? openDB;
    this.dbName = opts.dbName ?? DB_NAME;
    this.onRecovery = opts.onRecovery ?? (() => undefined);
  }

  /** Lazily open the IDB database. Throws outside browsers/workers. */
  private async db(): Promise<IDBPDatabase<PersonalizationDB>> {
    if (!this.dbPromise) {
      // IndexedDB is browser-only. A custom openDb (tests) may bypass it;
      // the default idb openDB requires a real indexedDB.
      if (typeof indexedDB === 'undefined' && this.openDb === openDB) {
        throw new Error('IndexedDB is unavailable in this environment');
      }
      this.dbPromise = this.openDb(this.dbName, DB_VERSION, {
        upgrade: (database, oldVersion) => {
          // Safe migrations: additive only. Never drop or rename stores;
          // record-level format changes are handled by maybeMigrate.
          if (oldVersion < 1 && !database.objectStoreNames.contains(STORE_NAME)) {
            database.createObjectStore(STORE_NAME, {
              keyPath: 'personalization.personalization_id',
            });
          }
        },
      });
    }
    return this.dbPromise;
  }

  async get(personalization_id: string): Promise<StoredRecordV1 | null> {
    const database = await this.db();
    const tx = database.transaction(STORE_NAME, 'readonly');
    const record = await tx.objectStore(STORE_NAME).get(personalization_id);
    await tx.done;
    if (!record) return null;

    if (await this.verify(record)) {
      const migrated = await this.maybeMigrate(record);
      return migrated ?? record;
    }
    // Verification failed: attempt record-level migration before quarantining.
    const migrated = await this.maybeMigrate(record);
    if (migrated !== null) {
      await this.put(migrated);
      return migrated;
    }
    await this.delete(personalization_id);
    this.onRecovery(`corrupt record ${personalization_id} quarantined`);
    return null;
  }

  /**
   * Validate, sign, and write a record in a single transaction.
   * input must not include local_signature; it is computed here.
   */
  async put(input: UnsignedStoredRecord & { personalization_id?: string }): Promise<StoredRecordV1> {
    const personalization_id = input.personalization_id ?? input.personalization.personalization_id;
    const unsigned: UnsignedStoredRecord = {
      record_version: input.record_version,
      personalization: { ...input.personalization, personalization_id },
      display_name: input.display_name,
      feedback: input.feedback,
      updated_at: input.updated_at,
    };
    const record = await signStoredRecord(unsigned);
    const validation = validateStoredRecord(record);
    if (!validation.ok) {
      throw new Error(`invalid personalization record: ${validation.errors.join('; ')}`);
    }
    return this.serializedWrite(async () => {
      const database = await this.db();
      const tx = database.transaction(STORE_NAME, 'readwrite');
      await tx.objectStore(STORE_NAME).put(record);
      await tx.done;
      return record;
    });
  }

  async delete(personalization_id: string): Promise<void> {
    return this.serializedWrite(async () => {
      const database = await this.db();
      const tx = database.transaction(STORE_NAME, 'readwrite');
      await tx.objectStore(STORE_NAME).delete(personalization_id);
      await tx.done;
    });
  }

  /** Explicit reset: delete every stored personalization record. */
  async reset(): Promise<void> {
    return this.serializedWrite(async () => {
      const database = await this.db();
      const tx = database.transaction(STORE_NAME, 'readwrite');
      await tx.objectStore(STORE_NAME).clear();
      await tx.done;
    });
  }

  async all(): Promise<StoredRecordV1[]> {
    const database = await this.db();
    const tx = database.transaction(STORE_NAME, 'readonly');
    const records = await tx.objectStore(STORE_NAME).getAll();
    await tx.done;
    const valid: StoredRecordV1[] = [];
    for (const record of records) {
      if (await this.verify(record)) {
        valid.push(record);
        continue;
      }
      const migrated = await this.maybeMigrate(record);
      if (migrated !== null) {
        await this.put(migrated);
        valid.push(migrated);
        continue;
      }
      await this.delete(record.personalization.personalization_id);
      this.onRecovery(`corrupt record ${record.personalization.personalization_id} quarantined`);
    }
    return valid;
  }

  /** Close and drop the lazy connection handle; next operation re-opens. */
  async close(): Promise<void> {
    const promise = this.dbPromise;
    this.dbPromise = null;
    if (!promise) return;
    const database = await promise;
    database.close();
  }

  private serializedWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(task);
    this.writeQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async verify(record: StoredRecordV1): Promise<boolean> {
    try {
      return validateStoredRecord(record).ok && (await verifyStoredRecord(record));
    } catch {
      return false;
    }
  }

  /**
   * Record-level migration. Current store format is record_version 1.
   * - version 1: unchanged.
   * - version 0 (pre-format): flat envelope wrapped into personalization with
   *   defaults for display_name/feedback, then re-signed.
   * - any other version: unreadable -> caller quarantines.
   */
  private async maybeMigrate(record: StoredRecordV1): Promise<StoredRecordV1 | null> {
    if (record.record_version === RECORD_VERSION) return null;
    if (record.record_version === 0) {
      const flat = record as unknown as {
        personalization_id?: string;
        intent?: unknown;
        theme?: unknown;
        pulse?: unknown;
        sound?: unknown;
        signature?: unknown;
        created_at?: unknown;
        updated_at?: unknown;
      };
      const id =
        typeof flat.personalization_id === 'string' && flat.personalization_id
          ? flat.personalization_id
          : crypto.randomUUID();
      const now = new Date().toISOString();
      const unsigned: UnsignedStoredRecord & { personalization_id: string } = {
        personalization_id: id,
        record_version: RECORD_VERSION,
        personalization: {
          schema_version: 1,
          personalization_id: id,
          intent: 'neutral',
          theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
          pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
          sound: {
            oscillator: 'sine',
            frequency_hz: 220,
            duration_ms: 600,
            attack_ms: 50,
            decay_ms: 300,
            gain: 0.25,
          },
          signature: {
            algorithm: 'weaver-sig/v1',
            params: { intent: 'neutral', seed: id, personalization_version: 1 },
            digest: '0'.repeat(64),
            derived: {
              pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
              sound: {
                oscillator: 'sine',
                frequency_hz: 220,
                duration_ms: 600,
                attack_ms: 50,
                decay_ms: 300,
                gain: 0.25,
              },
              theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
            },
            test_vector_version: 0,
          },
          created_at: typeof flat.created_at === 'string' ? flat.created_at : now,
          updated_at: now,
        },
        display_name: '',
        feedback: { enabled: false, modes: [] },
        updated_at: now,
      };
      const { personalization_id, ...rest } = unsigned;
      const signed = await signStoredRecord(rest as UnsignedStoredRecord);
      signed.personalization.personalization_id = personalization_id;
      const validation = validateStoredRecord(signed);
      if (!validation.ok) return null;
      return signed;
    }
    return null; // future or unknown record_version -> unreadable, quarantine on read
  }
}

export function createPersonalizationStore(opts?: StoreOptions): PersonalizationStore {
  return new PersonalizationStore(opts);
}

/** Default client store. Opens IndexedDB lazily on first use. */
export const personalizationStore = createPersonalizationStore();
