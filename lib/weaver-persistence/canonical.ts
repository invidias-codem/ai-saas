/**
 * Canonical JSON serialization.
 * Stable lexicographic key ordering at every nesting level
 * (PERSONALIZATION_FORMAT.md §5). Finite numbers only.
 */

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`non-finite number is not canonical: ${value}`);
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    result[key] = canonicalize(source[key]);
  }
  return result;
}
