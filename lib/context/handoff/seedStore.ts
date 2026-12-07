// lib/context/handoff/seedStore.ts
// SHS-0: Local filesystem persistence for handoff seeds.
// Atomic writes, session locking, revision integrity, recovery.

import { SessionCheckpoint, SessionEvent, HandoffSeed, StoreResult, HANDOFF_SCHEMA_VERSION } from './contracts';
import { promises as fs } from 'fs';
import { join } from 'path';

const HANDOFF_BASE_DIR = join(process.cwd(), '.hermes', 'handoffs');

function sessionDir(sessionId: string): string {
  const safeId = sessionId.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 64);
  return join(HANDOFF_BASE_DIR, safeId);
}

function checkpointPath(dir: string): string { return join(dir, 'checkpoint.json'); }
function eventsPath(dir: string): string { return join(dir, 'events.jsonl'); }
function handoffPath(dir: string): string { return join(dir, 'HANDOFF.md'); }
function lockPath(dir: string): string { return join(dir, '.lock'); }
function revisionPath(dir: string): string { return join(dir, '.revision'); }

async function ensureSessionDir(sessionId: string): Promise<string> {
  const dir = sessionDir(sessionId);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

class SessionLock {
  private locked = false;
  private lockFile: string;
  private lockDir: string;

  constructor(sessionId: string) {
    this.lockDir = sessionDir(sessionId);
    this.lockFile = lockPath(this.lockDir);
  }

  async acquire(timeoutMs = 15000): Promise<boolean> {
    try { await fs.mkdir(this.lockDir, { recursive: true, mode: 0o700 }); } catch { /* ignore */ }
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        await fs.writeFile(this.lockFile, process.pid.toString(), { flag: 'wx', mode: 0o600 });
        this.locked = true;
        return true;
      } catch {
        await new Promise(r => setTimeout(r, 20));
      }
    }
    return false;
  }

  async release(): Promise<void> {
    if (this.locked) {
      try { await fs.unlink(this.lockFile); } catch { /* ignore */ }
      this.locked = false;
    }
  }
}

export async function readCheckpoint(sessionId: string): Promise<SessionCheckpoint | null> {
  try {
    const content = await fs.readFile(checkpointPath(sessionDir(sessionId)), 'utf-8');
    return JSON.parse(content) as SessionCheckpoint;
  } catch { return null; }
}

export async function writeCheckpoint(
  sessionId: string,
  checkpoint: Omit<SessionCheckpoint, 'schemaVersion' | 'revision' | 'timestamp'> & { revision?: number }
): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const dir = await ensureSessionDir(sessionId);
    const cpPath = checkpointPath(dir);
    const revPath = revisionPath(dir);

    let revision = 1;
    try {
      const revContent = await fs.readFile(revPath, 'utf-8');
      revision = parseInt(revContent.trim(), 10) + 1;
    } catch { /* First write */ }

    if (checkpoint.revision && checkpoint.revision >= revision) {
      revision = checkpoint.revision + 1;
    }

    const fullCheckpoint: SessionCheckpoint = {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      timestamp: new Date().toISOString(),
      ...checkpoint,
      revision,
    } as SessionCheckpoint;

    const tmpPath = cpPath + `.tmp.${Date.now()}`;
    await fs.writeFile(tmpPath, JSON.stringify(fullCheckpoint, null, 2), { mode: 0o600 });
    await fs.rename(tmpPath, cpPath);
    await fs.writeFile(revPath, revision.toString(), { mode: 0o600 });

    return { success: true, path: cpPath, revision };
  } catch (err) {
    return { success: false, error: String(err) };
  } finally {
    await lock.release();
  }
}

export async function appendEvent(sessionId: string, event: Omit<SessionEvent, 'schemaVersion' | 'sessionId' | 'revision' | 'timestamp'>): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const dir = await ensureSessionDir(sessionId);
    const evPath = eventsPath(dir);
    const revPath = revisionPath(dir);

    let revision = 1;
    try {
      const revContent = await fs.readFile(revPath, 'utf-8');
      revision = parseInt(revContent.trim(), 10);
    } catch { revision = 1; }

    const fullEvent: SessionEvent = {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      sessionId,
      revision,
      timestamp: new Date().toISOString(),
      ...event,
    };

    await fs.appendFile(evPath, JSON.stringify(fullEvent) + '\n', { mode: 0o600 });
    return { success: true, path: evPath, revision };
  } catch (err) {
    return { success: false, error: String(err) };
  } finally {
    await lock.release();
  }
}

export async function readEvents(sessionId: string): Promise<SessionEvent[]> {
  try {
    const content = await fs.readFile(eventsPath(sessionDir(sessionId)), 'utf-8');
    return content.trim().split('\n').filter(l => l).map(l => JSON.parse(l) as SessionEvent);
  } catch { return []; }
}

export async function writeHandoff(sessionId: string, seed: HandoffSeed): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const dir = await ensureSessionDir(sessionId);
    const hpPath = handoffPath(dir);
    const tmpPath = hpPath + `.tmp.${Date.now()}`;
    await fs.writeFile(tmpPath, seed.markdown, { mode: 0o600 });
    await fs.rename(tmpPath, hpPath);
    return { success: true, path: hpPath };
  } catch (err) {
    return { success: false, error: String(err) };
  } finally {
    await lock.release();
  }
}

export async function readHandoff(sessionId: string): Promise<HandoffSeed | null> {
  try {
    const markdown = await fs.readFile(handoffPath(sessionDir(sessionId)), 'utf-8');
    return {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      sessionId,
      checkpointRevision: 0,
      generatedAt: new Date().toISOString(),
      trigger: 'MANUAL_SWITCH',
      markdown,
      estimatedTokens: Math.ceil(markdown.length / 4),
    };
  } catch { return null; }
}

export async function getLatestRevision(sessionId: string): Promise<number> {
  try {
    const content = await fs.readFile(revisionPath(sessionDir(sessionId)), 'utf-8');
    return parseInt(content.trim(), 10);
  } catch { return 0; }
}

export async function verifyIntegrity(sessionId: string): Promise<{ valid: boolean; errors: string[] }> {
  const errors: string[] = [];
  const dir = sessionDir(sessionId);
  try {
    const cp = await fs.readFile(checkpointPath(dir), 'utf-8');
    JSON.parse(cp);
  } catch (e) { errors.push(`checkpoint.json: ${e}`); }
  try {
    const ev = await fs.readFile(eventsPath(dir), 'utf-8');
    for (const line of ev.trim().split('\n').filter(l => l)) JSON.parse(line);
  } catch { /* optional */ }
  return { valid: errors.length === 0, errors };
}

export async function listSessions(): Promise<string[]> {
  try {
    const entries = await fs.readdir(HANDOFF_BASE_DIR, { withFileTypes: true });
    return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name);
  } catch { return []; }
}