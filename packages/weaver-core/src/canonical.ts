/**
 * @weaver-core v1 — canonical JSON serialization.
 *
 * Stable, lexicographic key ordering at every nesting level, UTF-8, fixed
 * number representation. Required so signatures verify identically across
 * platforms and versions.
 */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`non-finite number is not canonicalizable: ${value}`);
    return JSON.stringify(value); // fixed, canonical number representation
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
  }
  throw new Error(`non-canonicalizable value of type ${typeof value}`);
}

/**
 * Canonical JSON string: sorted keys, UTF-8, no trailing whitespace.
 */
export function canonicalJson(value: unknown): string {
  return canonicalize(value);
}
