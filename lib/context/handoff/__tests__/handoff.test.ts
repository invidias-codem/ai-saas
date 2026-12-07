// lib/context/handoff/__tests__/handoff.test.ts
// SHS-0: Deterministic tests for session handoff mechanism.

import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { promises as fs } from 'fs';
import { join } from 'path';
import {
  initializeSession,
  onCheckpoint,
  onToolStart,
  onToolComplete,
  onCommit,
  onTestRun,
  onModelSwitch,
  onProviderFailure,
  onSessionCompletion,
  recoverInterruptedSession,
  addRecentMessage,
  getActiveSession,
  readCheckpoint,
  readEvents,
  readHandoff,
  verifyIntegrity,
  generateHandoffSeed,
  buildResumeContext,
  formatResumePrompt,
  resetActiveSession,
} from '../index';
import { SessionCheckpoint } from '../contracts';

const TEST_TIMEOUT = 60000;

function uniqueSessionId(): string {
  return `test-session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function cleanupSession(sessionId: string): Promise<void> {
  try { await fs.rm(join(process.cwd(), '.hermes', 'handoffs', sessionId), { recursive: true }); } catch { /* ignore */ }
}

describe('SHS-0 Session Handoff', () => {
  let sessionId: string;

  beforeEach(async () => {
    resetActiveSession();
    sessionId = uniqueSessionId();
    await cleanupSession(sessionId);
  }, TEST_TIMEOUT);

  afterEach(async () => {
    resetActiveSession();
    await cleanupSession(sessionId);
  }, TEST_TIMEOUT);

  it('initializes a new session and writes checkpoint', async () => {
    const session = await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    expect(session.sessionId).toBe(sessionId);
    expect(session.workspaceId).toBe('test-workspace');
    expect(session.checkpoint.objective).toBe('Test objective');
    expect(session.checkpoint.revision).toBe(1);

    const checkpoint = await readCheckpoint(sessionId);
    expect(checkpoint).not.toBeNull();
    expect(checkpoint?.objective).toBe('Test objective');
  }, TEST_TIMEOUT);

  it('records checkpoint updates', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');

    const result = await onCheckpoint({
      objective: 'Updated objective',
      nextActionableTask: 'Do something',
      completedTasks: ['Task 1'],
    });

    expect(result.success).toBe(true);
    expect(result.revision).toBe(2);

    const session = getActiveSession();
    expect(session?.checkpoint.revision).toBe(2);
    expect(session?.checkpoint.objective).toBe('Updated objective');
  }, TEST_TIMEOUT);

  it('records tool operations', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');

    await onToolStart('op-1', 'test.tool', { arg: 'value' });
    let session = getActiveSession();
    expect(session?.checkpoint.pendingOperations).toHaveLength(1);
    expect(session?.checkpoint.pendingOperations[0].status).toBe('PENDING');

    await onToolComplete('op-1', { success: true });
    session = getActiveSession();
    expect(session?.checkpoint.pendingOperations[0].status).toBe('COMPLETED');
    expect(session?.checkpoint.pendingOperations[0].result).toEqual({ success: true });
  }, TEST_TIMEOUT);

  it('records commits and test runs', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');

    await onCommit('track-a', 'abc123', 'feat/track-a');
    await onTestRun('suite-1', 10, 0, 'All tests passed');

    const session = getActiveSession();
    expect(session?.checkpoint.commitIdentities['track-a']).toBe('abc123');
    expect(session?.checkpoint.verificationResults['suite-1']).toEqual({
      passed: 10, failed: 0, details: 'All tests passed',
    });
  }, TEST_TIMEOUT);

  it('generates deterministic handoff seed on model switch', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ nextActionableTask: 'Next task' });
    await onCommit('track-a', 'abc123', 'feat/track-a');
    addRecentMessage('user', 'Please continue');

    const handoff = await onModelSwitch('MANUAL_SWITCH', 'User requested switch', 'model-b', [
      { role: 'user', content: 'Please continue', timestamp: new Date().toISOString() },
    ]);

    expect(handoff).not.toBeNull();
    expect(handoff?.handoff.sessionId).toBe(sessionId);
    expect(handoff?.handoff.trigger).toBe('MANUAL_SWITCH');
    expect(handoff?.handoff.markdown).toContain('Test objective');
    expect(handoff?.handoff.markdown).toContain('abc123');
    expect(handoff?.handoff.markdown).toContain('Next task');
    expect(handoff?.handoff.estimatedTokens).toBeGreaterThan(0);

    const handoffFile = await readHandoff(sessionId);
    expect(handoffFile).not.toBeNull();
    expect(handoffFile?.markdown).toBe(handoff?.handoff.markdown);
  }, TEST_TIMEOUT);

  it('recovers interrupted session from persisted state', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ nextActionableTask: 'Recovered task' });
    await onCommit('track-b', 'def456', 'feat/track-b');

    resetActiveSession();
    const recovered = await recoverInterruptedSession(sessionId);
    expect(recovered).not.toBeNull();
    expect(recovered?.sessionId).toBe(sessionId);
    expect(recovered?.checkpoint.nextActionableTask).toBe('Recovered task');
    expect(recovered?.checkpoint.commitIdentities['track-b']).toBe('def456');
  }, TEST_TIMEOUT);

  it('handles provider failure (rate limit) with handoff', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ nextActionableTask: 'Rate limited task' });
    addRecentMessage('user', 'Continue please');

    const error = new Error('Rate limit exceeded: 429');
    const handoff = await onProviderFailure(error, 'fallback-model', [
      { role: 'user', content: 'Continue please', timestamp: new Date().toISOString() },
    ]);

    expect(handoff).not.toBeNull();
    expect(handoff?.handoff.trigger).toBe('RATE_LIMIT');
    expect(handoff?.handoff.markdown).toContain('Rate limited task');
  }, TEST_TIMEOUT);

  it('completes session with final handoff', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ completedTasks: ['Task 1', 'Task 2'] });

    const handoff = await onSessionCompletion('All tasks completed successfully');
    expect(handoff).not.toBeNull();
    if (!handoff) throw new Error('Expected session completion handoff');
    expect(handoff.trigger).toBe('SESSION_COMPLETION');
    expect(handoff.markdown).toContain('All tasks completed successfully');
  }, TEST_TIMEOUT);

  it('builds resume context and formats prompt', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ nextActionableTask: 'Resume task' });
    await onCommit('track-c', 'ghi789', 'feat/track-c');

    const handoffResult = await onModelSwitch('MANUAL_SWITCH', 'Switch', 'model-c', []);
    expect(handoffResult).not.toBeNull();

    const { handoff, resumePrompt } = handoffResult!;
    expect(resumePrompt).toContain('GOVERNING INSTRUCTIONS');
    expect(resumePrompt).toContain('AUTHORIZATION POLICY');
    expect(resumePrompt).toContain('SESSION HANDOFF SEED');
    expect(resumePrompt).toContain('CURRENT TASK');
    expect(resumePrompt).toContain('CONTINUATION RULES');
    expect(resumePrompt).toContain('Test objective');
    expect(resumePrompt).toContain('ghi789');
  }, TEST_TIMEOUT);

  it('verifies integrity of persisted files', async () => {
    await initializeSession(sessionId, 'test-workspace', 'Test objective', 'Initial task');
    await onCheckpoint({ nextActionableTask: 'Integrity task' });

    const integrity = await verifyIntegrity(sessionId);
    expect(integrity.valid).toBe(true);
    expect(integrity.errors).toHaveLength(0);
  }, TEST_TIMEOUT);

  it('generates handoff seed within token budget', () => {
    const mockCheckpoint: SessionCheckpoint = {
      schemaVersion: 1, sessionId: 'test', workspaceId: 'test', revision: 1,
      timestamp: new Date().toISOString(), objective: 'Small objective',
      userRequirements: [], completedTasks: [],
      repositoryState: { repo: '', branch: '', head: '', changedFiles: [], untrackedFiles: [] },
      commitIdentities: {}, verificationResults: {}, unverifiedClaims: [],
      pendingOperations: [], knownBlockers: [], architecturalDecisions: [],
      nextActionableTask: '', evidenceReferences: {},
    };

    const handoff = generateHandoffSeed(mockCheckpoint, [], [], 'MANUAL_SWITCH', 2000);
    expect(handoff.estimatedTokens).toBeGreaterThan(0);
    expect(handoff.estimatedTokens).toBeLessThan(2000);
  }, TEST_TIMEOUT);
});