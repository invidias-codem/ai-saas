/** A missing or unqualified exact count is unknown, never zero. */
export function qualifiedExactCount(result: {
  count: number | null;
  error: unknown;
  status: number;
}): number | null {
  if (result.error || (result.status !== 200 && result.status !== 206)) return null;
  const count = result.count;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
    ? count : null;
}
