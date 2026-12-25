import { z } from 'zod';

export const colors = { Violet: 263, Copper: 24, Sage: 147, Ice: 201, Rose: 327 };
export const views = ['Discover', 'Studio', 'Workspace', 'Profile'] as const;
export const modes = ['Explore', 'Sense', 'Play', 'Reframe'] as const;
export type View = (typeof views)[number];
export type Mode = (typeof modes)[number];

const percent = z.number().int().min(0).max(100);
const preferences = z.object({
  name: z.string().trim().min(1).max(24),
  hue: z.number().refine(h => Object.values(colors).includes(h)),
  speed: percent,
  intensity: percent,
  reduced: z.boolean(),
});
const entry = z.object({
  title: z.enum(['Note', 'Explore', 'Reframe']),
  text: z.string().trim().min(1).max(2000),
  date: z.number().int().nonnegative().max(8640000000000000),
});
const snapshot = z.object({ settings: preferences, notes: z.array(entry) });
export type Preferences = z.infer<typeof preferences>;
export type Entry = z.infer<typeof entry>;
export type Snapshot = z.infer<typeof snapshot>;
export const defaults: Preferences = {
  name: 'Weaver', hue: colors.Violet, speed: 45, intensity: 72, reduced: false,
};

// This is the local notebook for one Clerk identity and organization.
// No sharing with anonymous previews or the server-backed workspace store.
export function storageKey(userId: string, orgId?: string | null) {
  if (!userId) throw new Error('Missing account');
  return 'lattice.weaver.genesis.v1.' + JSON.stringify([userId, orgId ?? null]);
}

export function readSnapshot(key: string) {
  const empty: Snapshot = { settings: defaults, notes: [] };
  try {
    const raw = window.localStorage.getItem(key);
    return { data: raw === null ? empty : snapshot.parse(JSON.parse(raw)), sessionOnly: false };
  } catch {
    // Leave unreadable data intact. Never overwrite it with the initial defaults.
    return { data: empty, sessionOnly: true };
  }
}

export function writeSnapshot(key: string, next: Snapshot) {
  try {
    window.localStorage.setItem(key, JSON.stringify(snapshot.parse(next)));
    return true;
  } catch {
    return false;
  }
}

export function viewFor(hash: string): View {
  return views.find(view => '#' + view.toLowerCase() === hash) ?? 'Discover';
}

export type Gesture = 'Tap' | 'Hold' | 'Next' | 'Previous';
export function gesture(dx: number, dy: number, elapsed: number, moved: boolean): Gesture | null {
  if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'Next' : 'Previous';
  if (moved || Math.hypot(dx, dy) > 10) return null;
  return elapsed >= 500 ? 'Hold' : 'Tap';
}

export const prompts = {
  Explore: [
    'What would you build if you only had an afternoon?',
    'Which everyday task would you love to make effortless?',
    'What’s something you wish you could explain more simply?',
    'What would you try if the first version could stay private?',
    'Which two of your interests have never met?',
  ],
  Reframe: [
    'What would this look like from a beginner’s point of view?',
    'If you removed one step, which one could disappear?',
    'What evidence would change your mind?',
    'Which constraint could become a useful feature?',
    'How would you solve this with half the time?',
  ],
};
