/**
 * @file ucol/proceduralMemory.ts
 * @description Stub/re-export of ProceduralMemory for the ucol-node package.
 *
 * Standalone stub — always returns null (fast-path disabled).
 */

export interface ToolStep {
  tool: string;
  command: string;
  args: string[];
  expectedOutputShape?: Record<string, unknown>;
}

export interface ProceduralRecord {
  id: string;
  userId: string;
  taskType: string;
  taskDescription: string;
  toolSequence: ToolStep[];
  successCount: number;
  failureCount: number;
  confidence: number;
  avgLatencyMs: number;
  promotedAt: string | null;
  lastUsedAt: string;
}

export interface ProceduralMatch {
  record: ProceduralRecord;
  similarity: number;
  isStableMacro: boolean;
}

export async function findProceduralMatch(
  _agentId: string,
  _query: string,
): Promise<ProceduralMatch | null> {
  return null;
}

export async function recordExecution(
  _agentId: string,
  _query: string,
  _taskType: string,
  _toolSequence: ToolStep[],
  _success: boolean,
): Promise<void> {
  // no-op
}

export default { findProceduralMatch, recordExecution };
