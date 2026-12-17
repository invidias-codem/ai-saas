import type { Mode } from './model';

const features = ['Explore', 'Sense', 'Play', 'Reframe', 'Studio'] as const;
type Feature = Mode | 'Studio';
export const discoveryThreshold = 3;
export type Progress = { seen: Feature[]; dismissed: boolean };

// Only controls when to suggest an upgrade. It can never grant access.
export function readProgress(scope: string): Progress {
  try {
    const value = JSON.parse(localStorage.getItem(scope + '.discovery') ?? 'null');
    return {
      seen: features.filter(name => Array.isArray(value?.seen) && value.seen.includes(name)),
      dismissed: value?.dismissed === true,
    };
  } catch {
    return { seen: [], dismissed: false };
  }
}

export function advance(current: Progress, feature: Feature | 'dismiss'): Progress {
  if (feature === 'dismiss') return { ...current, dismissed: true };
  if (current.seen.includes(feature)) return current;
  return { ...current, seen: [...current.seen, feature] };
}

export function showInvitation(progress: Progress, premium: boolean) {
  return !premium && !progress.dismissed && progress.seen.length >= discoveryThreshold;
}
