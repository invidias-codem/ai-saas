// lib/context/handoff/lifecycle.ts
// SHS-0: Handoff lifecycle hooks for model transitions, compaction, recovery.

import {
  SessionCheckpoint,
  SessionEvent,
  HandoffSeed,
  HandoffTrigger,
  PendingOperation,
  StoreResult,
  SessionScope,
  HANDOFF_SCHEMA_VERSION,
} from './contracts';
import {
  readCheckpoint,
  writeCheckpoint,
  appendEvent,
  readEvents,
  writeHandoff,
  verifyIntegrity,
} from './seedStore';
import { generateHandoffSeed } from './seedGenerator';
import { buildResumeContext, formatResumePrompt, extractPendingOperations } from './resumeContext';

export interface ActiveSessionState extends SessionScope {
  sessionId: string;
  checkpoint: SessionCheckpoint;
  events: SessionEvent[];
  recentMessages: Array<{ role: string; content: string; timestamp: string }>;
  pendingTask: string;
}

// Local CLI/test lifecycle only. Web fallback passes an explicit request-local session.
let activeSession: ActiveSessionState | null = null;

function scopeOf(session: ActiveSessionState): SessionScope {
  return { userId: session.userId, workspaceId: session.workspaceId };
}

function requireSuccess(result: StoreResult, action: string): void {
  if (!result.success) throw new Error(`${action}: ${result.error || 'unknown persistence failure'}`);
}

async function appendSessionEvent(
  session: ActiveSessionState,
  event: Parameters<typeof appendEvent>[1],
): Promise<void> {
  requireSuccess(await appendEvent(session.sessionId, event, scopeOf(session)), 'Handoff event persistence failed');
}

export async function initializeSession(
  sessionId: string,
  workspaceId: string,
  initialObjective: string,
  initialTask: string,
  userId = 'local',
  activate = true,
): Promise<ActiveSessionState> {
  const scope = { userId, workspaceId };
  const existingCheckpoint = await readCheckpoint(sessionId, scope);
  if (existingCheckpoint) {
    const integrity = await verifyIntegrity(sessionId, scope);
    if (!integrity.valid) throw new Error(`Session integrity check failed: ${integrity.errors.join(', ')}`);
    const session: ActiveSessionState = {
      sessionId, ...scope, checkpoint: existingCheckpoint,
      events: await readEvents(sessionId, scope), recentMessages: [], pendingTask: initialTask,
    };
    if (activate) activeSession = session;
    return session;
  }

  const checkpoint: SessionCheckpoint = {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    sessionId, ...scope,
    revision: 1,
    timestamp: new Date().toISOString(),
    objective: initialObjective,
    userRequirements: [], completedTasks: [],
    repositoryState: { repo: 'invidias-codem/ai-saas', branch: 'unknown', head: 'unknown', changedFiles: [], untrackedFiles: [] },
    commitIdentities: {}, verificationResults: {}, unverifiedClaims: [],
    pendingOperations: [], knownBlockers: [], architecturalDecisions: [],
    nextActionableTask: initialTask, evidenceReferences: {},
  };
  requireSuccess(await writeCheckpoint(sessionId, { ...checkpoint, revision: undefined }), 'Failed to write initial checkpoint');
  const persisted = await readCheckpoint(sessionId, scope);
  if (!persisted) throw new Error('Initial checkpoint was not readable after persistence');
  const session: ActiveSessionState = { sessionId, ...scope, checkpoint: persisted, events: [], recentMessages: [], pendingTask: initialTask };
  if (activate) activeSession = session;
  return session;
}

export function getActiveSession(): ActiveSessionState | null {
  return activeSession;
}

export function resetActiveSession(): void {
  activeSession = null;
}

export async function onCheckpoint(
  updates: Partial<Omit<SessionCheckpoint, 'schemaVersion' | 'sessionId' | 'userId' | 'workspaceId' | 'revision' | 'timestamp'>>,
  session: ActiveSessionState | null = activeSession,
): Promise<StoreResult> {
  if (!session) return { success: false, error: 'No active session' };
  const next = { ...session.checkpoint, ...updates };
  const result = await writeCheckpoint(session.sessionId, next);
  if (result.success) {
    const persisted = await readCheckpoint(session.sessionId, scopeOf(session));
    if (!persisted || persisted.revision !== result.revision) {
      return { success: false, error: 'Checkpoint integrity verification failed after write' };
    }
    session.checkpoint = persisted;
    session.pendingTask = persisted.nextActionableTask;
  }
  return result;
}

export async function onToolStart(
  operationId: string,
  toolName: string,
  args: Record<string, unknown>,
  idempotent = false,
  session: ActiveSessionState | null = activeSession,
): Promise<void> {
  if (!session) return;
  const existing = session.checkpoint.pendingOperations.find(op => op.operationId === operationId);
  if (existing) {
    if (existing.toolName !== toolName || JSON.stringify(existing.arguments) !== JSON.stringify(args)) {
      throw new Error(`Duplicate operationId with different operation: ${operationId}`);
    }
    return;
  }
  const op: PendingOperation = {
    operationId, toolName, arguments: args,
    startedAt: new Date().toISOString(), status: 'PENDING', idempotent,
  };
  requireSuccess(await onCheckpoint({ pendingOperations: [...session.checkpoint.pendingOperations, op] }, session), 'Tool-start checkpoint failed');
  await appendSessionEvent(session, { type: 'TOOL_START', payload: { operationId, toolName, arguments: args, idempotent } });
}

export async function onToolComplete(operationId: string, result: unknown, session: ActiveSessionState | null = activeSession): Promise<void> {
  if (!session) return;
  const existing = session.checkpoint.pendingOperations.find(op => op.operationId === operationId);
  if (!existing || existing.status === 'COMPLETED') return;
  const pendingOperations = session.checkpoint.pendingOperations.map(op =>
    op.operationId === operationId ? { ...op, status: 'COMPLETED' as const, result } : op
  );
  requireSuccess(await onCheckpoint({ pendingOperations }, session), 'Tool-completion checkpoint failed');
  await appendSessionEvent(session, { type: 'TOOL_COMPLETE', payload: { operationId, result } });
}

export async function onToolFailed(operationId: string, error: string, session: ActiveSessionState | null = activeSession): Promise<void> {
  if (!session) return;
  if (!session.checkpoint.pendingOperations.some(op => op.operationId === operationId)) return;
  const pendingOperations = session.checkpoint.pendingOperations.map(op =>
    op.operationId === operationId ? { ...op, status: 'FAILED' as const, error } : op
  );
  requireSuccess(await onCheckpoint({ pendingOperations }, session), 'Tool-failure checkpoint failed');
  await appendSessionEvent(session, { type: 'TOOL_FAILED', payload: { operationId, error } });
}

export async function onCommit(track: string, commitSha: string, branch: string, session: ActiveSessionState | null = activeSession): Promise<void> {
  if (!session) return;
  requireSuccess(await onCheckpoint({
    commitIdentities: { ...session.checkpoint.commitIdentities, [track]: commitSha },
    repositoryState: { ...session.checkpoint.repositoryState, branch, head: commitSha },
  }, session), 'Commit checkpoint failed');
  await appendSessionEvent(session, { type: 'COMMIT', payload: { track, commitSha, branch } });
}

export async function onTestRun(
  suite: string,
  passed: number,
  failed: number,
  details: string,
  session: ActiveSessionState | null = activeSession,
): Promise<void> {
  if (!session) return;
  requireSuccess(await onCheckpoint({
    verificationResults: { ...session.checkpoint.verificationResults, [suite]: { passed, failed, details } },
  }, session), 'Test-run checkpoint failed');
  await appendSessionEvent(session, { type: 'TEST_RUN', payload: { suite, passed, failed, details } });
}

export async function onCompaction(
  originalTokens: number,
  compactedTokens: number,
  details: Record<string, unknown> = {},
  session: ActiveSessionState | null = activeSession,
): Promise<void> {
  if (!session) return;
  const reduction = originalTokens > 0 ? Math.round((1 - compactedTokens / originalTokens) * 100) : 0;
  await appendSessionEvent(session, { type: 'COMPACTION', payload: { originalTokens, compactedTokens, reduction: `${reduction}%`, ...details } });
}

export async function onModelSwitch(
  trigger: HandoffTrigger,
  reason: string,
  targetModel: string,
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
  session: ActiveSessionState | null = activeSession,
): Promise<{ handoff: HandoffSeed; resumePrompt: string; providerResumePrompt: string } | null> {
  if (!session) return null;
  const scope = scopeOf(session);
  session.recentMessages = recentMessages;
  const allEvents = await readEvents(session.sessionId, scope);
  const reconciled = extractPendingOperations(session.checkpoint, allEvents, true).map(op =>
    op.status === 'PENDING' ? { ...op, status: 'UNKNOWN' as const } : op
  );
  const knownBlockers = trigger === 'RATE_LIMIT' || trigger === 'PROVIDER_FAILURE'
    ? [...session.checkpoint.knownBlockers, reason].slice(-20)
    : session.checkpoint.knownBlockers;
  requireSuccess(await onCheckpoint({ pendingOperations: reconciled, knownBlockers, nextActionableTask: session.pendingTask }, session), 'Model-switch checkpoint failed');

  const handoff = generateHandoffSeed(session.checkpoint, allEvents, session.recentMessages, trigger);
  requireSuccess(await writeHandoff(session.sessionId, handoff, scope), 'Handoff persistence failed');
  const eventType = trigger === 'MANUAL_SWITCH'
    ? 'MODEL_SWITCH'
    : trigger === 'CONTEXT_COMPACTION'
      ? 'COMPACTION'
      : trigger === 'SESSION_COMPLETION'
        ? 'NOTE'
        : 'PROVIDER_FAILURE';
  await appendSessionEvent(session, {
    type: eventType,
    payload: { from: 'current', to: targetModel, reason, trigger, handoffRevision: handoff.checkpointRevision },
  });

  const integrity = await verifyIntegrity(session.sessionId, scope);
  const persisted = await readCheckpoint(session.sessionId, scope);
  if (!integrity.valid || !persisted || persisted.revision !== handoff.checkpointRevision) {
    throw new Error(`Checkpoint integrity/scope validation failed: ${integrity.errors.join(', ')}`);
  }
  const pendingOps = extractPendingOperations(persisted, allEvents);
  const resumeContext = buildResumeContext(handoff, session.recentMessages, session.pendingTask, pendingOps, persisted.evidenceReferences, scope);
  return {
    handoff,
    resumePrompt: formatResumePrompt(resumeContext),
    providerResumePrompt: formatResumePrompt(resumeContext, false),
  };
}

export async function onProviderFailure(
  error: Error,
  targetModel: string,
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
  session: ActiveSessionState | null = activeSession,
): Promise<{ handoff: HandoffSeed; resumePrompt: string; providerResumePrompt: string } | null> {
  const isRateLimit = (error as { status?: number }).status === 429 || /429|rate limit/i.test(error.message);
  return onModelSwitch(isRateLimit ? 'RATE_LIMIT' : 'PROVIDER_FAILURE', error.message, targetModel, recentMessages, session);
}

export async function onSessionCompletion(summary: string): Promise<HandoffSeed | null> {
  if (!activeSession) return null;
  requireSuccess(await onCheckpoint({
    nextActionableTask: summary,
    completedTasks: [...activeSession.checkpoint.completedTasks, `Session completed: ${summary}`],
  }), 'Session-completion checkpoint failed');
  const result = await onModelSwitch('SESSION_COMPLETION', summary, 'none', activeSession.recentMessages);
  return result?.handoff ?? null;
}

export async function recoverInterruptedSession(
  sessionId: string,
  scope?: SessionScope,
  activate = true,
): Promise<ActiveSessionState | null> {
  if (!scope) throw new Error('Recovery requires trusted user/workspace scope');
  const checkpoint = await readCheckpoint(sessionId, scope);
  if (!checkpoint) return null;
  const integrity = await verifyIntegrity(sessionId, scope);
  if (!integrity.valid) throw new Error(`Recovery integrity check failed: ${integrity.errors.join(', ')}`);
  const session: ActiveSessionState = {
    sessionId, ...scope, checkpoint,
    events: await readEvents(sessionId, scope), recentMessages: [], pendingTask: checkpoint.nextActionableTask,
  };
  if (checkpoint.pendingOperations.some(op => op.status === 'PENDING')) {
    requireSuccess(await onCheckpoint({
      pendingOperations: checkpoint.pendingOperations.map(op => op.status === 'PENDING' ? { ...op, status: 'UNKNOWN' as const } : op),
    }, session), 'Interrupted-operation reconciliation failed');
  }
  if (activate) activeSession = session;
  return session;
}

export function addRecentMessage(role: string, content: string): void {
  if (!activeSession) return;
  activeSession.recentMessages.push({ role, content, timestamp: new Date().toISOString() });
  if (activeSession.recentMessages.length > 100) activeSession.recentMessages = activeSession.recentMessages.slice(-100);
}

export function getSessionId(): string | null {
  return activeSession?.sessionId ?? null;
}
