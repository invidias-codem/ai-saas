// lib/context/handoff/contracts.ts
// SHS-0: Typed contracts for session handoff seeds.

export const HANDOFF_SCHEMA_VERSION = 1;

export type HandoffTrigger =
  | 'MANUAL_SWITCH'
  | 'RATE_LIMIT'
  | 'PROVIDER_FAILURE'
  | 'CONTEXT_COMPACTION'
  | 'INTERRUPTED_SESSION'
  | 'SESSION_COMPLETION';

export interface SessionScope {
  userId: string;
  workspaceId: string;
}

export interface PendingOperation {
  operationId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  startedAt: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'UNKNOWN';
  /** Defaults to false. UNKNOWN/non-idempotent outcomes never replay automatically. */
  idempotent: boolean;
  result?: unknown;
  error?: string;
}

export interface SessionCheckpoint extends SessionScope {
  schemaVersion: number;
  sessionId: string;
  revision: number;
  timestamp: string;
  objective: string;
  userRequirements: string[];
  completedTasks: string[];
  repositoryState: {
    repo: string;
    branch: string;
    head: string;
    changedFiles: string[];
    untrackedFiles: string[];
  };
  commitIdentities: Record<string, string>;
  verificationResults: Record<string, { passed: number; failed: number; details: string }>;
  unverifiedClaims: string[];
  pendingOperations: PendingOperation[];
  knownBlockers: string[];
  architecturalDecisions: string[];
  nextActionableTask: string;
  evidenceReferences: Record<string, string>;
}

export interface SessionEvent {
  schemaVersion: number;
  sessionId: string;
  revision: number;
  timestamp: string;
  type: 'CHECKPOINT' | 'TOOL_START' | 'TOOL_COMPLETE' | 'TOOL_FAILED' | 'COMMIT' | 'TEST_RUN' | 'MODEL_SWITCH' | 'PROVIDER_FAILURE' | 'COMPACTION' | 'ERROR' | 'NOTE';
  payload: Record<string, unknown>;
}

export interface HandoffSeed {
  schemaVersion: number;
  sessionId: string;
  checkpointRevision: number;
  generatedAt: string;
  trigger: HandoffTrigger;
  markdown: string;
  estimatedTokens: number;
}

export interface ResumeContext extends SessionScope {
  systemInstructions: string;
  authorizationPolicy: string;
  handoffSeed: HandoffSeed;
  recentMessages: Array<{ role: string; content: string; timestamp: string }>;
  pendingTask: string;
  pendingOperations: PendingOperation[];
  evidenceReferences: Record<string, string>;
}

export interface StoreResult {
  success: boolean;
  path?: string;
  revision?: number;
  error?: string;
}