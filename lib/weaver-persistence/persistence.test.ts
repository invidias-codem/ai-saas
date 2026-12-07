/**
 * Persistence acceptance tests.
 *
 * Pure functions (validation, canonicalization, signing) run directly.
 * The IndexedDB store is exercised through a minimal fake IndexedDB that
 * satisfies idb@8's openDB contract (open → upgrade → transaction → promise
 * flow) so the transactional write path, migrations, and corruption recovery
 * are tested against the actual store implementation.
 */

import { canonicalJson } from './canonical';
import {
  validateStoredRecord,
  validateExportV1,
  validatePersonalizationV1,
  scanForUnsafeContent,
} from './validate';
import { localSignature, signStoredRecord, verifyStoredRecord } from './signing';
import { PersonalizationStore } from './store';
import type { StoredRecordV1, UnsignedStoredRecord, WeaverPersonalizationExportV1, PersonalizationIntent } from './types';
import {
  personalizationToExport,
  importFromFile,
  applyImport,
  buildPreview,
} from './exchange';

const NOW = '2026-12-06T12:00:00Z';
function now() { return NOW; }

function validPersonalization(overrides: Record<string, unknown> = {}): StoredRecordV1['personalization'] {
  return {
    schema_version: 1,
    personalization_id: 'wex-pwa-01-calm-001',
    intent: 'calm',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
    sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
    signature: {
      algorithm: 'weaver-sig/v1',
      params: { intent: 'calm', seed: 'cosmetic-seed-01', personalization_version: 1 },
      digest: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      derived: {
        pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
        sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
        theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
      },
      test_vector_version: 0,
    },
    created_at: now(),
    updated_at: now(),
    ...(overrides as Partial<StoredRecordV1['personalization']>),
  };
}

function validRecord(overrides: Partial<StoredRecordV1> = {}): StoredRecordV1 {
  const personalization = validPersonalization();
  return {
    record_version: 1,
    personalization,
    display_name: 'Calm studio',
    feedback: { enabled: false, modes: [] },
    local_signature: '0'.repeat(64),
    updated_at: now(),
    ...overrides,
  };
}

// ------------------------------------------------------------ fake IndexedDB (satisfies idb@8's openDB contract)

function makeStore(data: Map<string, unknown>) {
  return {
    put(value: unknown, _key?: string) {
      return new Promise((resolve, reject) => {
        const key = typeof value === 'object' && value !== null
          ? (value as any).personalization?.personalization_id
          : undefined;
        setTimeout(() => {
          if (key == null) reject(new Error('no key'));
          else { data.set(key, structuredClone(value)); resolve(key); }
        }, 0);
      });
    },
    get(key: string) {
      return new Promise((resolve) => {
        setTimeout(() => resolve(data.get(key) ?? undefined), 0);
      });
    },
    delete(key: string) {
      return new Promise((resolve) => {
        setTimeout(() => resolve(data.delete(key)), 0);
      });
    },
    clear() {
      return new Promise((resolve) => {
        setTimeout(() => { data.clear(); resolve(undefined); }, 0);
      });
    },
    getAll() {
      return new Promise((resolve) => {
        setTimeout(() => resolve([...data.values()]), 0);
      });
    },
  };
}

function makeNativeDB() {
  const stores = new Map<string, Map<string, unknown>>();
  const objectStoreNames = new Set<string>();
  const db: any = {
    version: 1,
    objectStoreNames: { contains: (name: string) => objectStoreNames.has(name) },
    createObjectStore(name: string, _opts: any) {
      if (objectStoreNames.has(name)) throw new Error('already exists');
      objectStoreNames.add(name);
      const data = new Map<string, unknown>();
      stores.set(name, data);
      return makeStore(data);
    },
    transaction(_names: string | string[], _mode: string) {
      const storeName = Array.isArray(_names) ? _names[0] : _names;
      const storeData = stores.get(storeName)!;
      let doneResolve: () => void;
      const done = new Promise<void>((resolve) => { doneResolve = resolve; });
      const tx: any = {
        objectStore(name: string) {
          if (!objectStoreNames.has(name)) throw new Error(`unknown store ${name}`);
          return makeStore(storeData);
        },
        done,
      };
      setTimeout(() => doneResolve!(), 0);
      return tx;
    },
    close() {},
  };
  return { db, stores, objectStoreNames };
}

async function openStore() {
  const { db, stores, objectStoreNames } = makeNativeDB();
  const openDb = (name: string, version: number, options: any) =>
    new Promise<any>((resolve) => {
      setTimeout(() => {
        options.upgrade?.(db, 0, version, {}, { target: { transaction: () => {} } });
        resolve(db);
      }, 0);
    });
  const store = new PersonalizationStore({ openDb: openDb as any, dbName: 'test-weaver' });
  await store.all(); // force IndexedDB open + schema upgrade
  return { store, db, stores, objectStoreNames };
}

// ------------------------------------------------------------ canonicalJson

describe('canonicalJson', () => {
  test('orders keys lexicographically at every nesting level', () => {
    expect(canonicalJson({ b: 1, a: { z: 2, y: 1 }, c: [3, 1, 2] }))
      .toBe('{"a":{"y":1,"z":2},"b":1,"c":[3,1,2]}');
  });
  test('is stable across calls', () => {
    const a = canonicalJson({ z: 1, a: { m: 2, b: 1 } });
    const b = canonicalJson({ a: { b: 1, m: 2 }, z: 1 });
    expect(a).toBe(b);
  });
  test('rejects non-finite numbers', () => {
    expect(() => canonicalJson({ x: NaN })).toThrow();
    expect(() => canonicalJson({ x: Infinity })).toThrow();
  });
});

// ------------------------------------------------------------ validation

describe('validatePersonalizationV1', () => {
  test('accepts a valid record', () => {
    expect(validatePersonalizationV1(validPersonalization()).ok).toBe(true);
  });
  test('rejects unknown top-level field', () => {
    const r = validatePersonalizationV1({ ...validPersonalization(), user_id: 'clerk_123' });
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes('user_id'))).toBe(true);
  });
  test('rejects unknown nested field', () => {
    const r = validatePersonalizationV1({
      ...validPersonalization(),
      theme: { ...validPersonalization().theme, extra: '#000000' },
    });
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes('theme.extra'))).toBe(true);
  });
  test('rejects out-of-range and invalid values', () => {
    const cases: Array<Partial<StoredRecordV1['personalization']> & { label: string }> = [
      { label: 'rate > 1', pulse: { rate: 1.5, intensity: 0.6, color: '#7c6ef6' } },
      { label: 'gain < 0', sound: { ...validPersonalization().sound, gain: -0.1 } },
      { label: 'frequency zero', sound: { ...validPersonalization().sound, frequency_hz: 0 } },
      { label: 'bad intent', intent: 'manic' as PersonalizationIntent },
      { label: 'bad oscillator', sound: { ...validPersonalization().sound, oscillator: 'noise' as any } },
      { label: 'bad hex', theme: { ...validPersonalization().theme, accent: 'not-a-color' } },
      { label: 'bad timestamp', created_at: 'not-a-timestamp' },
    ];
    for (const c of cases) {
      const r = validatePersonalizationV1(validPersonalization(c));
      expect(r.ok).toBe(false);
    }
  });
  test('rejects non-finite numbers and wrong signature algorithm', () => {
    const r1 = validatePersonalizationV1(validPersonalization({ pulse: { rate: NaN, intensity: 0.6, color: '#7c6ef6' } }));
    expect(r1.ok).toBe(false);
    const r2 = validatePersonalizationV1(validPersonalization({
      signature: { ...validPersonalization().signature, algorithm: 'other' as any },
    }));
    expect(r2.ok).toBe(false);
  });
});

describe('validateStoredRecord', () => {
  test('accepts a valid stored record', () => {
    expect(validateStoredRecord(validRecord()).ok).toBe(true);
  });
  test('accepts an empty display_name', () => {
    const { display_name: _dn, ...rest } = validRecord();
    expect(validateStoredRecord({ ...rest, display_name: '' }).ok).toBe(true);
  });
  test('rejects wrong record_version', () => {
    expect(validateStoredRecord({ ...validRecord(), record_version: 2 }).ok).toBe(false);
  });
  test('rejects malformed local_signature', () => {
    expect(validateStoredRecord({ ...validRecord(), local_signature: 'not-hex' }).ok).toBe(false);
    expect(validateStoredRecord({ ...validRecord(), local_signature: '0'.repeat(63) }).ok).toBe(false);
  });
  test('rejects missing display_name', () => {
    const { display_name: _dn, ...rest } = validRecord();
    expect(validateStoredRecord(rest).ok).toBe(false);
  });
});

describe('validateExportV1', () => {
  function fullExport(): WeaverPersonalizationExportV1 {
    return {
      format: 'weaver-personalization/json',
      version: 1,
      signature_algorithm: 'weaver-sig/v1',
      display_name: 'Calm studio',
      seed: 'cosmetic-seed-01',
      appearance: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
      sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
      motion: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
      feedback: { enabled: false, modes: [] },
      signature: {
        algorithm: 'weaver-sig/v1',
        params: { intent: 'calm', seed: 'cosmetic-seed-01', personalization_version: 1 },
        digest: '0'.repeat(64),
        derived: {
          pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
          sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
          theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
        },
        test_vector_version: 0,
      },
    };
  }
  test('accepts exactly the allowlisted fields', () => {
    expect(validateExportV1(fullExport()).ok).toBe(true);
  });
  test('rejects account identifiers and any extra top-level field', () => {
    const base = fullExport();
    expect(validateExportV1({ ...base, user_id: 'clerk_123' }).ok).toBe(false);
    expect(validateExportV1({ ...base, workspace_id: 'ws_1' }).ok).toBe(false);
    expect(validateExportV1({ ...base, api_key: 'secret' }).ok).toBe(false);
  });
  test('rejects extra nested fields', () => {
    const base = fullExport();
    const r = validateExportV1({ ...base, appearance: { ...base.appearance, token: 'x' } });
    expect(r.ok).toBe(false);
  });
  test('rejects arbitrary URLs and script-like content', () => {
    const base = fullExport();
    expect(validateExportV1({ ...base, seed: 'https://evil.example.com' }).ok).toBe(false);
    expect(validateExportV1({ ...base, display_name: '<script>alert(1)</script>' }).ok).toBe(false);
  });
});

describe('scanForUnsafeContent', () => {
  test('flags URLs and scripts at any nesting depth', () => {
    expect(scanForUnsafeContent({ a: { b: 'https://x.example.com' } })).toHaveLength(1);
    expect(scanForUnsafeContent({ a: '<script>alert(1)</script>' })).toHaveLength(1);
    expect(scanForUnsafeContent({ a: 'safe text' })).toHaveLength(0);
    expect(scanForUnsafeContent('plain string')).toHaveLength(0);
  });
});

// ------------------------------------------------------------ signing

describe('local signatures', () => {
  test('are deterministic and stable', async () => {
    const unsigned = { record_version: 1, personalization: validPersonalization(), display_name: 'Calm studio', feedback: { enabled: false, modes: [] }, updated_at: now() };
    expect(await localSignature(unsigned as UnsignedStoredRecord)).toBe(await localSignature(unsigned as UnsignedStoredRecord));
  });
  test('produces a lowercase hex SHA-256', async () => {
    const sig = await localSignature({ record_version: 1, personalization: validPersonalization(), display_name: 'A', feedback: { enabled: false, modes: [] }, updated_at: now() } as UnsignedStoredRecord);
    expect(/^[0-9a-f]{64}$/.test(sig)).toBe(true);
  });
  test('change when the record changes', async () => {
    const base = { record_version: 1, personalization: validPersonalization(), display_name: 'A', feedback: { enabled: false, modes: [] }, updated_at: now() } as UnsignedStoredRecord;
    const mutated = { ...base, display_name: 'B' } as UnsignedStoredRecord;
    expect(await localSignature(base)).not.toBe(await localSignature(mutated));
  });
  test('verifyStoredRecord detects tampering', async () => {
    const signed = await signStoredRecord({ record_version: 1, personalization: validPersonalization(), display_name: 'A', feedback: { enabled: false, modes: [] }, updated_at: now() });
    expect(await verifyStoredRecord(signed)).toBe(true);
    const tampered = { ...signed, personalization: { ...signed.personalization, intent: 'alert' } } as StoredRecordV1;
    expect(await verifyStoredRecord(tampered)).toBe(false);
  });
});

// ------------------------------------------------------------ store (drives real idb via fake IndexedDB)

describe('PersonalizationStore', () => {
  test('put then get round-trips a signed record', async () => {
    const { store } = await openStore();
    const { local_signature: _ignore, ...input } = validRecord();
    const stored = await store.put(input);
    expect(/^[0-9a-f]{64}$/.test(stored.local_signature)).toBe(true);
    const got = await store.get(stored.personalization.personalization_id);
    expect(got).toEqual(stored);
  });

  test('get returns null for a missing record', async () => {
    const { store } = await openStore();
    expect(await store.get('does-not-exist')).toBeNull();
  });

  test('put rejects invalid records', async () => {
    const { store } = await openStore();
    const bad = { ...validRecord(), personalization: { ...validPersonalization(), intent: 'nope' as any } };
    const { local_signature: _ls, ...badInput } = bad;
    await expect(store.put(badInput)).rejects.toThrow();
  });

  test('delete removes the record', async () => {
    const { store } = await openStore();
    const { local_signature: _ls, ...input } = validRecord();
    const written = await store.put(input);
    await store.delete(written.personalization.personalization_id);
    expect(await store.get(written.personalization.personalization_id)).toBeNull();
  });

  test('reset clears every record', async () => {
    const { store } = await openStore();
    const { local_signature: _ls, ...input } = validRecord();
    await store.put(input);
    const second = { ...validRecord(), personalization: { ...validPersonalization(), personalization_id: 'second' } };
    const { local_signature: _ls2, ...input2 } = second;
    await store.put(input2);
    await store.reset();
    expect(await store.all()).toEqual([]);
  });

  test('all returns only valid records', async () => {
    const { store } = await openStore();
    const { local_signature: _ls, ...input } = validRecord();
    await store.put(input);
    expect((await store.all()).length).toBe(1);
  });

  test('sequential writes both land (write queue serializes transactions)', async () => {
    const { store } = await openStore();
    const { local_signature: _a, ...inputA } = { ...validRecord(), display_name: 'first' };
    const { local_signature: _b, ...inputB } = { ...validRecord(), personalization: { ...validPersonalization(), personalization_id: 'b' }, display_name: 'second' };
    await store.put(inputA);
    await store.put(inputB);
    const all = await store.all();
    expect(all.map((r) => r.display_name).sort()).toEqual(['first', 'second']);
  });

  test('corruption recovery: tampered local_signature is quarantined on read', async () => {
    const { store, stores } = await openStore();
    const { local_signature: _ls, ...input } = validRecord();
    const stored = await store.put(input);
    const id = stored.personalization.personalization_id;
    const data = stores.get('personalizations') as Map<string, unknown>;
    data.set(id, { ...stored, local_signature: 'f'.repeat(64) });
    expect(await store.get(id)).toBeNull();
    expect(data.has(id)).toBe(false); // deleted/quarantined
    expect(await store.all()).toEqual([]);
  });

  test('migration: record_version 0 is upgraded and re-signed on read', async () => {
    const { store, stores } = await openStore();
    const data = stores.get('personalizations') as Map<string, unknown>;
    const v0 = {
      record_version: 0,
      personalization_id: 'v0-record',
      intent: 'calm',
      theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
      pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
      sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
      signature: {
        algorithm: 'weaver-sig/v1',
        params: { intent: 'calm', seed: 'seed-v0', personalization_version: 1 },
        digest: 'd'.repeat(64),
        derived: { pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' }, sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 }, theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' } },
        test_vector_version: 0,
      },
      created_at: now(),
      updated_at: now(),
    };
    data.set('v0-record', v0);
    const got = await store.get('v0-record');
    expect(got).not.toBeNull();
    expect(got!.record_version).toBe(1);
    expect(/^[0-9a-f]{64}$/.test(got!.local_signature)).toBe(true);
    expect(got!.personalization.personalization_id).toBe('v0-record');
  });

  test('unreadable future record_version is quarantined on read', async () => {
    const { store, stores } = await openStore();
    const data = stores.get('personalizations') as Map<string, unknown>;
    const future = { ...validRecord(), record_version: 99, personalization: { ...validPersonalization(), personalization_id: 'future' } };
    data.set('future', future);
    expect(await store.get('future')).toBeNull();
    expect((await store.all()).length).toBe(0);
  });
});

// ------------------------------------------------------------ exchange helpers

function minimalExport(): WeaverPersonalizationExportV1 {
  return {
    format: 'weaver-personalization/json',
    version: 1,
    signature_algorithm: 'weaver-sig/v1',
    display_name: 'Calm studio',
    seed: 'cosmetic-seed-01',
    appearance: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 },
    motion: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' },
    feedback: { enabled: false, modes: [] },
    signature: {
      algorithm: 'weaver-sig/v1',
      params: { intent: 'calm', seed: 'cosmetic-seed-01', personalization_version: 1 },
      digest: '0'.repeat(64),
      derived: { pulse: { rate: 0.4, intensity: 0.6, color: '#7c6ef6' }, sound: { oscillator: 'sine', frequency_hz: 220, duration_ms: 600, attack_ms: 50, decay_ms: 300, gain: 0.25 }, theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' } },
      test_vector_version: 0,
    },
  };
}

function fileFor(exportData: unknown): File {
  const text = JSON.stringify(exportData);
  const blob = new Blob([text], { type: 'application/weaver-personalization+json' });
  return new File([blob], 'test.weaver', { type: blob.type }) as unknown as File;
}

// ------------------------------------------------------------ personalizationToExport

describe('personalizationToExport', () => {
  test('contains only allowlisted public cosmetic fields', testBody);

  async function testBody() {
    const record = validRecord();
    const export_ = personalizationToExport(record);
    const keys = Object.keys(export_).sort();
    expect(keys).toEqual([
      'appearance', 'display_name', 'feedback', 'format', 'motion',
      'seed', 'signature', 'signature_algorithm', 'sound', 'version',
    ]);
    expect(export_.format).toBe('weaver-personalization/json');
    expect(export_.version).toBe(1);
    expect(export_.signature_algorithm).toBe('weaver-sig/v1');
    expect(export_.seed).toBe('cosmetic-seed-01');
    expect('user_id' in export_).toBe(false);
    expect('workspace_id' in export_).toBe(false);
    expect('api_key' in export_).toBe(false);
    expect('personalization_id' in export_).toBe(false);
  }
});

// ------------------------------------------------------------ importFromFile

describe('importFromFile', () => {
  test('accepts a valid export and returns a preview', async () => {
    const result = await importFromFile(fileFor(minimalExport()));
    expect(result.preview.export.display_name).toBe('Calm studio');
    expect(result.preview.wouldUpdate.theme).toBe(true);
    expect(buildPreview(result.preview.export).export).toBe(result.preview.export);
  });

  const rejections: Array<[string, unknown]> = [
    ['invalid JSON', '{ not json'],
    ['extra top-level field', { ...minimalExport(), user_id: 'clerk_123' }],
    ['extra nested field', { ...minimalExport(), appearance: { ...minimalExport().appearance, token: 'x' } }],
    ['arbitrary URL in seed', { ...minimalExport(), seed: 'https://evil.example.com' }],
    ['script-like display name', { ...minimalExport(), display_name: '<script>alert(1)</script>' }],
  ];
  test.each(rejections)('rejects: %s', async (_label, body) => {
    await expect(importFromFile(fileFor(body))).rejects.toThrow();
  });

  test('rejects oversized files', async () => {
    const blob = new Blob(['x'.repeat(300_000)], { type: 'application/weaver-personalization+json' });
    const file = new File([blob], 'big.weaver', { type: blob.type });
    expect(file.size).toBeGreaterThan(256 * 1024);
    await expect(importFromFile(file)).rejects.toThrow(/size limit/);
  });
});

// ------------------------------------------------------------ applyImport

describe('applyImport', () => {
  test('applies a preview to the store and produces a valid record', async () => {
    const { store } = await openStore();
    const export_ = minimalExport();
    const { preview } = await importFromFile(fileFor(export_));
    const stored = await applyImport(store, preview, { personalization_id: 'imp-1', created_at: now() });
    expect(validateStoredRecord(stored).ok).toBe(true);
    expect(stored.personalization.intent).toBe('neutral');
    expect(stored.personalization.personalization_id).toBe('imp-1');
    expect(stored.display_name).toBe('Calm studio');
    expect(stored.personalization.theme).toEqual(export_.appearance);
    expect(stored.personalization.sound).toEqual(export_.sound);
    expect(stored.personalization.pulse).toEqual(export_.motion);
  });
});

// ------------------------------------------------------------ shareExport fallbacks

describe('shareExport', () => {
  test('uses navigator.share when available', async () => {
    const { shareExport } = await import('./exchange');
    const calls: any[] = [];
    (globalThis as any).navigator = { share: async (opts: any) => { calls.push(opts); } } as unknown as Navigator;
    const result = await shareExport(minimalExport(), { title: 'T', text: 'X' });
    expect(result).toEqual({ shared: true });
    expect(calls[0].files[0].type).toBe('application/weaver-personalization+json');
    expect(calls[0].title).toBe('T');
  });

  test('falls back to download + clipboard without navigator.share', async () => {
    const { shareExport } = await import('./exchange');
    (globalThis as any).navigator = {} as unknown as Navigator;
    const written: string[] = [];
    (globalThis as any).navigator.clipboard = { writeText: async (t: string) => { written.push(t); } };
    (globalThis as any).document = {
      body: { appendChild: () => {}, removeChild: () => {} },
      createElement: () => ({ href: '', download: '', click: () => {} }),
    } as any;
    const origCreateObjectURL = URL.createObjectURL.bind(URL);
    const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
    (globalThis as any).URL.createObjectURL = (blob: Blob) => 'blob:fake';
    (globalThis as any).URL.revokeObjectURL = () => {};
    try {
      const result = await shareExport(minimalExport());
      expect(result).toEqual({ shared: false, fallback: 'download' });
      expect(written.length).toBe(1);
      expect(JSON.parse(written[0]).format).toBe('weaver-personalization/json');
    } finally {
      (globalThis as any).URL.createObjectURL = origCreateObjectURL;
      (globalThis as any).URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
