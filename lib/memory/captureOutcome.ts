import { logger } from '@/lib/logger';
import type { captureMemory } from '@/lib/ragMemory';

export async function observeMemoryCapture(task: ReturnType<typeof captureMemory>) {
  const receipt = await task.catch(() => null);
  if (receipt?.success && receipt.memoryId) return 'stored';
  const status = receipt?.error === 'Rate limit' ? 'rate_limited' : 'unavailable';
  logger.warn('[Memory] No confirmed summary write', { status });
  return status;
}
