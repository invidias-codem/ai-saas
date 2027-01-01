import {
  appearanceKeys, bubbleInk, original, readAppearance, saveAppearance, scenes, swatches,
} from '../../components/weaver-genesis/appearance';
import { storageKey } from '../../components/weaver-genesis/model';

function luminance(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const value = parseInt(hex.slice(2 * i + 1, 2 * i + 3), 16) / 255;
    return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  }, 0);
}

function contrast(fill: string) {
  const a = luminance(fill);
  const b = luminance(bubbleInk(fill));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('outgoing text stays readable on presets, custom fills and the old workspace color', () => {
  expect(contrast(original.bubble)).toBeGreaterThan(7);
  for (const fill of [...Object.values(swatches), '#eaefe6', '#a003f1', '#ffff00', '#114477']) {
    expect(contrast(fill)).toBeGreaterThanOrEqual(4.5);
  }
  for (let i = 0; i <= 255; i++) {
    expect(contrast('#' + i.toString(16).padStart(2, '0').repeat(3))).toBeGreaterThanOrEqual(4.5);
  }
});

describe('Weaver chat appearance', () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const keys = appearanceKeys('owner', 'team', 'chat1');
  const other = appearanceKeys('owner', 'team', 'chat2');
  const store = new Map<string, string>();
  const chosen = { bubble: '#bcddef', scene: 'Grove' } as const;

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      localStorage: { getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store) },
    } });
  });
  afterEach(() => {
    if (old) Object.defineProperty(globalThis, 'window', old);
    else Reflect.deleteProperty(globalThis, 'window');
  });

  test('one chat can override the default without changing icon, notes or other identities', () => {
    const notebook = storageKey('owner', 'team');
    store.set(notebook, 'untouched');
    expect(readAppearance(keys.chat)).toBeUndefined();
    expect(saveAppearance(keys, chosen, false)).toBe(true);
    expect(readAppearance(keys.chat)).toEqual(chosen);
    expect(readAppearance(other.chat)).toBeUndefined();
    expect(readAppearance(keys.base)).toBeUndefined();
    expect(readAppearance(appearanceKeys('owner', null, 'chat1').chat)).toBeUndefined();
    expect(readAppearance(appearanceKeys('other', 'team', 'chat1').chat)).toBeUndefined();
    expect(store.get(notebook)).toBe('untouched');
  });

  test('save default, preserve other overrides, and resume inheritance on reset', () => {
    saveAppearance(other, { ...chosen, scene: 'Dunes' }, false);
    saveAppearance(keys, { ...chosen, scene: 'Aurora' }, false);
    saveAppearance(keys, chosen, true);
    expect(readAppearance(keys.chat)).toBeUndefined();
    expect(readAppearance(other.base)).toEqual(chosen);
    expect(readAppearance(other.chat)?.scene).toBe('Dunes');
    saveAppearance(other, chosen, false);
    expect(readAppearance(other.chat)).toBeUndefined();
    saveAppearance(keys, original, true);
    expect(readAppearance(other.base)).toEqual(original);
  });

  test.each(scenes)('round-trips the %s background', scene => {
    expect(saveAppearance(keys, { ...chosen, scene }, false)).toBe(true);
    expect(readAppearance(keys.chat)).toEqual({ ...chosen, scene });
  });

  test.each(['{', '{"bubble":"url(https://other.test)","scene":"Dusk"}',
    '{"bubble":"#abcdef","scene":"unknown"}', '{"bubble":"#abcd","scene":"Dusk"}'])(
    'does not render or overwrite invalid stored data %s', raw => {
      store.set(keys.chat, raw);
      expect(readAppearance(keys.chat)).toBeUndefined();
      expect(store.get(keys.chat)).toBe(raw);
    },
  );

  test('denied browser storage returns a temporary preference signal', () => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
    expect(readAppearance(keys.chat)).toBeUndefined();
    expect(saveAppearance(keys, chosen, true)).toBe(false);
  });
});
