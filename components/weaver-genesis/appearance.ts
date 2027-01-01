import { z } from 'zod';
import { storageKey } from './model';

export const swatches = {
  Plum: '#51374e', Violet: '#7145ce', Rose: '#b62d66', Peach: '#ffc6a2',
  Ocean: '#2159b0', Jade: '#136158', Sage: '#aed9bf',
};
export const scenes = ['Dusk', 'Aurora', 'Coast', 'Dunes', 'Grove', 'Midnight'] as const;
const schema = z.object({
  bubble: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  scene: z.enum(scenes),
});
export type Appearance = z.infer<typeof schema>;
export const original: Appearance = { bubble: swatches.Plum, scene: 'Dusk' };

// Prefer Weaver's warm white when possible. Around middle luminance, pick
// whichever of pure black and white has the higher contrast ratio.
export function bubbleInk(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
  if (luminance < 0.16) return '#fff9f3';
  return luminance > 0.179 ? '#000000' : '#ffffff';
}

export function appearanceKeys(owner: string, org: string | null, conversation: string) {
  const base = storageKey(owner, org) + '.appearance.v1';
  return { base, chat: base + '.' + JSON.stringify(conversation) };
}
export type AppearanceKeys = ReturnType<typeof appearanceKeys>;

export function readAppearance(key: string): Appearance | undefined {
  try {
    const value = window.localStorage.getItem(key);
    if (value) return schema.parse(JSON.parse(value));
  } catch { /* Leave inaccessible or invalid settings alone. */ }
}

export function saveAppearance(keys: AppearanceKeys, value: Appearance, asDefault: boolean) {
  try {
    const data = schema.parse(value);
    const inherited = readAppearance(keys.base) ?? original;
    if (asDefault) window.localStorage.setItem(keys.base, JSON.stringify(data));
    // Choosing the inherited theme restores inheritance for this chat.
    if (asDefault || (data.scene === inherited.scene && data.bubble === inherited.bubble)) {
      window.localStorage.removeItem(keys.chat);
    } else {
      window.localStorage.setItem(keys.chat, JSON.stringify(data));
    }
    return true;
  } catch {
    return false;
  }
}
