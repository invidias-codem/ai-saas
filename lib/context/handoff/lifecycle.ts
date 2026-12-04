// lib/context/handoff/lifecycle.ts
// SHS-0: Handoff lifecycle hooks for model transitions, compaction, recovery.

import {
  SessionCheckpoint,
  SessionEvent,
  HandoffSeed,
  HandoffTrigger,
  PendingOperation,
  StoreResult,
  HANDOFF_SCHEMA_VERSION,
} from './contracts';
import {
  readCheckpoint,
  writeCheckpoint,
  appendEvent,
  readEvents,
  writeHandoff,
  getLatestRevision,
  verifyIntegrity,
} from './seedStore';
import { generateHandoffSeed } from './seedGenerator';
import { buildResumeContext, formatResumePrompt, extractPendingOperations } from './resumeContext';

interface ActiveSessionState {
  sessionId: string;
  workspaceId: string;
  checkpoint: SessionCheckpoint;
  events: SessionEvent[];
  recentMessages: Array<{ role: string; content: string; timestamp: string }>;
  pendingTask: string;
}

let activeSession: ActiveSessionState | null = null;

export async function initializeSession(
  sessionId: string,
  workspaceId: string,
  initialObjective: string,
  initialTask: string,
): Promise<ActiveSessionState> {
  const existingCheckpoint = await readCheckpoint(sessionId);
  const existingEvents = await readEvents(sessionId);

  if (existingCheckpoint && existingEvents.length > 0) {
    const revision = await getLatestRevision(sessionId);
    const integrity = await verifyIntegrity(sessionId);
    if (!integrity.valid) {
      console.warn(`[handoff] Session ${sessionId} integrity check failed: ${integrity.errors.join(', ')}`);
    }
    activeSession = {
      sessionId, workspaceId, checkpoint: existingCheckpoint,
      events: existingEvents, recentMessages: [], pendingTask: initialTask,
    };
    console.log(`[handoff] Recovered session ${sessionId} at revision ${revision}`);
    return activeSession;
  }

  const now = new Date().toISOString();
  const checkpoint: SessionCheckpoint = {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    sessionId, workspaceId,
    revision: 1,
    timestamp: now, objective: initialObjective,
    userRequirements: [], completedTasks: [],
    repositoryState: { repo: 'invidias-codem/ai-saas', branch: 'unknown', head: 'unknown', changedFiles: [], untrackedFiles: [] },
    commitIdentities: {}, verificationResults: {}, unverifiedClaims: [],
    pendingOperations: [], knownBlockers: [], architecturalDecisions: [],
    nextActionableTask: initialTask, evidenceReferences: {},
  };

  const writeResult = await writeCheckpoint(sessionId, { ...checkpoint, revision: undefined });
  if (!writeResult.success) throw new Error(`Failed to write initial checkpoint: ${writeResult.error}`);
  checkpoint.revision = writeResult.revision ?? 1;

  activeSession = {
    sessionId, workspaceId, checkpoint, events: [], recentMessages: [], pendingTask: initialTask,
  };
  console.log(`[handoff] Initialized new session ${sessionId}`);
  return activeSession;
}

export function getActiveSession(): ActiveSessionState | null {
  return activeSession;
}

export function resetActiveSession(): void {
  activeSession = null;
}

export async function onCheckpoint(
  updates: Partial<Omit<SessionCheckpoint, 'schemaVersion' | 'sessionId' | 'workspaceId' | 'revision' | 'timestamp'>>,
): Promise<StoreResult> {
  if (!activeSession) return { success: false, error: 'No active session' };
  activeSession.checkpoint = { ...activeSession.checkpoint, ...updates };
  const result = await writeCheckpoint(activeSession.sessionId, activeSession.checkpoint);
  if (result.success && result.revision) activeSession.checkpoint.revision = result.revision;
  return result;
}

export async function onToolStart(operationId: string, toolName: string, args: Record<string, unknown>): Promise<void> {
  if (!activeSession) return;
  const op: PendingOperation = { operationId, toolName, arguments: args, startedAt: new Date().toISOString(), status: 'PENDING' };
  activeSession.checkpoint.pendingOperations.push(op);
  await onCheckpoint({ pendingOperations: activeSession.checkpoint.pendingOperations });
  await appendEvent(activeSession.sessionId, { type: 'TOOL_START', payload: { operationId, toolName, arguments: args } });
}

export async function onToolComplete(operationId: string, result: unknown): Promise<void> {
  if (!activeSession) return;
  const op = activeSession.checkpoint.pendingOperations.find(o => o.operationId === operationId);
  if (op) { op.status = 'COMPLETED'; op.result = result; }
  await onCheckpoint({ pendingOperations: activeSession.checkpoint.pendingOperations });
  await appendEvent(activeSession.sessionId, { type: 'TOOL_COMPLETE', payload: { operationId, result } });
}

export async function onToolFailed(operationId: string, error: string): Promise<void> {
  if (!activeSession) return;
  const op = activeSession.checkpoint.pendingOperations.find(o => o.operationId === operationId);
  if (op) { op.status = 'FAILED'; op.error = error; }
  await onCheckpoint({ pendingOperations: activeSession.checkpoint.pendingOperations });
  await appendEvent(activeSession.sessionId, { type: 'TOOL_FAILED', payload: { operationId, error } });
}

export async function onCommit(track: string, commitSha: string, branch: string): Promise<void> {
  if (!activeSession) return;
  activeSession.checkpoint.commitIdentities[track] = commitSha;
  activeSession.checkpoint.repositoryState.branch = branch;
  activeSession.checkpoint.repositoryState.head = commitSha;
  await onCheckpoint({
    commitIdentities: activeSession.checkpoint.commitIdentities,
    repositoryState: activeSession.checkpoint.repositoryState,
  });
  await appendEvent(activeSession.sessionId, { type: 'COMMIT', payload: { track, commitSha, branch } });
}

export async function onTestRun(suite: string, passed: number, failed: number, details: string): Promise<void> {
  if (!activeSession) return;
  activeSession.checkpoint.verificationResults[suite] = { passed, failed, details };
  await onCheckpoint({ verificationResults: activeSession.checkpoint.verificationResults });
  await appendEvent(activeSession.sessionId, { type: 'TEST_RUN', payload: { suite, passed, failed, details } });
}

export async function onCompaction(originalTokens: number, compactedTokens: number): Promise<void> {
  if (!activeSession) return;
  await appendEvent(activeSession.sessionId, {
    type: 'COMPACTION',
    payload: { originalTokens, compactedTokens, reduction: `${Math.round((1 - compactedTokens / originalTokens) * 100)}%` },
  });
}

export async function onModelSwitch(
  trigger: HandoffTrigger,
  reason: string,
  targetModel: string,
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
): Promise<{ handoff: HandoffSeed; resumePrompt: string } | null> {
  if (!activeSession) return null;
  const session = activeSession;

  session.recentMessages = recentMessages;
  const allEvents = await readEvents(session.sessionId);
  const handoff = generateHandoffSeed(session.checkpoint, allEvents, session.recentMessages, trigger);

  const writeResult = await writeHandoff(session.sessionId, handoff);
  if (!writeResult.success) {
    console.error(`[handoff] Failed to persist handoff: ${writeResult.error}`);
    return null;
  }

  await appendEvent(session.sessionId, {
    type: 'MODEL_SWITCH',
    payload: { from: 'current', to: targetModel, reason, trigger, handoffRevision: handoff.checkpointRevision },
  });

  const pendingOps = extractPendingOperations(session.checkpoint, allEvents.filter(e => e.revision > (session.checkpoint.revision ?? 0)));
  const resumeContext = buildResumeContext(handoff, session.recentMessages, session.pendingTask, pendingOps, session.checkpoint.evidenceReferences);
  const resumePrompt = formatResumePrompt(resumeContext);

  console.log(`[handoff] Model switch prepared: ${trigger} -> ${targetModel}, handoff tokens: ${handoff.estimatedTokens}`);
  return { handoff, resumePrompt };
}

export async function onProviderFailure(
  error: Error,
  targetModel: string,
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
): Promise<{ handoff: HandoffSeed; resumePrompt: string } | null> {
  const isRateLimit = error.message.includes('429') || error.message.includes('rate limit');
  return onModelSwitch(isRateLimit ? 'RATE_LIMIT' : 'PROVIDER_FAILURE', error.message, targetModel, recentMessages);
}

export async function onSessionCompletion(summary: string): Promise<HandoffSeed | null> {
  if (!activeSession) return null;
  await onCheckpoint({
    nextActionableTask: summary,
    completedTasks: [...activeSession.checkpoint.completedTasks, `Session completed: ${summary}`],
  });
  const allEvents = await readEvents(activeSession.sessionId);
  const handoff = generateHandoffSeed(activeSession.checkpoint, allEvents, activeSession.recentMessages, 'SESSION_COMPLETION');
  await writeHandoff(activeSession.sessionId, handoff);
  await appendEvent(activeSession.sessionId, { type: 'NOTE', payload: { note: `Session completed: ${summary}` } });
  console.log(`[handoff] Session ${activeSession.sessionId} completed`);
  return handoff;
}

export async function recoverInterruptedSession(sessionId: string): Promise<ActiveSessionState | null> {
  const checkpoint = await readCheckpoint(sessionId);
  if (!checkpoint) return null;
  const events = await readEvents(sessionId);
  if (events.length === 0) return null;
  const integrity = await verifyIntegrity(sessionId);
  if (!integrity.valid) console.warn(`[handoff] Recovery integrity check failed for ${sessionId}: ${integrity.errors.join(', ')}`);
  activeSession = {
    sessionId, workspaceId: checkpoint.workspaceId, checkpoint, events,
    recentMessages: [], pendingTask: checkpoint.nextActionableTask,
  };
  console.log(`[handoff] Recovered interrupted session ${sessionId} at revision ${checkpoint.revision}`);
  return activeSession;
}

export function addRecentMessage(role: string, content: string): void {
  if (!activeSession) return;
  activeSession.recentMessages.push({ role, content, timestamp: new Date().toISOString() });
  if (activeSession.recentMessages.length > 100) activeSession.recentMessages = activeSession.recentMessages.slice(-100);
}

export function getSessionId(): string | null {
  return activeSession?.sessionId ?? null;
}