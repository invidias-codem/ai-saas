// lib/context/handoff/compactionCli.ts
// Supported shell -> tsx boundary for the existing SHS lifecycle.

import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { dirname } from 'path';
import {
  initializeSession,
  onCheckpoint,
  onCompaction,
  onModelSwitch,
  resetActiveSession,
} from './lifecycle';
import { readEvents, readHandoff } from './seedStore';

export async function compactSessionContext(contextFile: string, summaryFile: string): Promise<void> {
  const context = await fs.readFile(contextFile, 'utf8');
  const digest = createHash('sha256').update(context).digest('hex');
  const userId = process.env.LATTICE_USER_ID || 'local';
  const workspaceId = process.env.LATTICE_WORKSPACE_ID || 'unscoped';
  const sessionId = process.env.LATTICE_SESSION_ID ||
    `cli-${createHash('sha256').update(`${userId}\0${workspaceId}`).digest('hex').slice(0, 32)}`;
  const scope = { userId, workspaceId };
  resetActiveSession();
  try {
    const session = await initializeSession(
      sessionId,
      workspaceId,
      process.env.LATTICE_OBJECTIVE || context.split('\n').find(Boolean)?.slice(0, 500) || 'CLI session compaction',
      process.env.LATTICE_PENDING_TASK || 'Resume from persisted handoff; reconcile pending operations manually.',
      userId,
    );
    if (!process.env.LATTICE_PENDING_TASK) session.pendingTask = session.checkpoint.nextActionableTask;
    const completion = (await readEvents(sessionId, scope)).find(event =>
      event.type === 'COMPACTION' &&
      event.payload.compactionSha256 === digest &&
      event.payload.handoffRevision === session.checkpoint.revision
    );
    const existing = completion ? await readHandoff(sessionId, scope) : null;
    if (existing?.trigger === 'CONTEXT_COMPACTION' && existing.checkpointRevision === session.checkpoint.revision) {
      await writeSummary(summaryFile, sessionId, session.checkpoint.revision, true);
      return;
    }

    const checkpoint = await onCheckpoint({
      unverifiedClaims: [...session.checkpoint.unverifiedClaims, `Compacted context (${digest}): ${context}`],
      evidenceReferences: { ...session.checkpoint.evidenceReferences, compactionSha256: digest },
    });
    if (!checkpoint.success) throw new Error(`Compaction checkpoint failed: ${checkpoint.error}`);
    const result = await onModelSwitch('CONTEXT_COMPACTION', `context ${digest}`, 'none', [
      { role: 'assistant', content: context, timestamp: new Date().toISOString() },
    ]);
    if (!result) throw new Error('Compaction handoff was not created');
    await onCompaction(Math.ceil(context.length / 4), result.handoff.estimatedTokens, {
      compactionSha256: digest,
      handoffRevision: result.handoff.checkpointRevision,
    });
    const persisted = await readHandoff(sessionId, scope);
    if (persisted?.trigger !== 'CONTEXT_COMPACTION' || persisted.checkpointRevision !== result.handoff.checkpointRevision) {
      throw new Error('Compaction handoff verification failed');
    }
    await writeSummary(summaryFile, sessionId, result.handoff.checkpointRevision, false);
  } finally {
    resetActiveSession();
  }
}

async function writeSummary(
  summaryFile: string,
  sessionId: string,
  revision: number,
  duplicate: boolean,
): Promise<void> {
  await fs.mkdir(dirname(summaryFile), { recursive: true, mode: 0o700 });
  const summary = JSON.stringify({
    compacted_at: new Date().toISOString(),
    note: 'SHS checkpoint and handoff persisted before context flush',
    session_id: sessionId,
    checkpoint_revision: revision,
    duplicate,
  }, null, 2);
  const temporary = `${summaryFile}.${process.pid}.tmp`;
  await fs.writeFile(temporary, summary, { mode: 0o600 });
  await fs.rename(temporary, summaryFile);
}

if (require.main === module) {
  const [contextFile, summaryFile] = process.argv.slice(2);
  if (!contextFile || !summaryFile) {
    console.error('Usage: tsx lib/context/handoff/compactionCli.ts <context-file> <summary-file>');
    process.exit(2);
  }
  compactSessionContext(contextFile, summaryFile).catch(error => {
    console.error(`SHS compaction failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
