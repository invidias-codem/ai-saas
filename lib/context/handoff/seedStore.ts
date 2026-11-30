// lib/context/handoff/seedStore.ts
// SHS-0: Local POSIX filesystem persistence for handoff seeds.

import { SessionCheckpoint, SessionEvent, HandoffSeed, StoreResult, SessionScope, HandoffTrigger, HANDOFF_SCHEMA_VERSION } from './contracts';
import { sanitizeCheckpoint, sanitizeEvent } from './seedGenerator';
import { randomUUID } from 'crypto';
import { promises as fs, constants as fsConstants, type Stats } from 'fs';
import { dirname, join, parse, resolve, sep } from 'path';

export const MAX_CHECKPOINT_BYTES = 1_000_000;
export const MAX_EVENT_BYTES = 256_000;
export const MAX_EVENTS_BYTES = 4_000_000;
export const MAX_HANDOFF_BYTES = 32_000;

function handoffBaseDir(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.LATTICE_HANDOFF_DIR || join(process.cwd(), '.hermes', 'handoffs'));
}
function sessionDir(sessionId: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(sessionId)) throw new Error('Invalid sessionId');
  return join(/*turbopackIgnore: true*/ handoffBaseDir(), sessionId);
}
function checkpointPath(dir: string): string { return join(dir, 'checkpoint.json'); }
function eventsPath(dir: string): string { return join(dir, 'events.jsonl'); }
function handoffPath(dir: string): string { return join(dir, 'HANDOFF.md'); }
function lockPath(dir: string): string { return join(dir, '.lock'); }
function isMissing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === 'ENOENT'; }
function sameIdentity(a: { dev: number; ino: number }, b: { dev: number; ino: number }): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}
function assertPosix(): void {
  if (process.platform === 'win32') throw new Error('SHS secure filesystem qualification currently requires POSIX open semantics');
}
function assertPrivateDirectory(stat: { isDirectory(): boolean; uid: number; mode: number }, path: string): void {
  if (!stat.isDirectory()) throw new Error(`Directory expected: ${path}`);
  if (process.getuid && stat.uid !== process.getuid()) throw new Error(`Directory owner rejected: ${path}`);
  if ((stat.mode & 0o022) !== 0) throw new Error(`Directory must not be group/other writable: ${path}`);
}
async function assertNoSymlinkAncestors(path: string): Promise<void> {
  const absolute = resolve(path);
  const { root } = parse(absolute);
  let current = root;
  for (const component of absolute.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, component);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) throw new Error(`Symbolic link rejected: ${current}`);
    } catch (error) {
      if (isMissing(error)) break;
      throw error;
    }
  }
}
async function assertDirectory(path: string): Promise<Stats> {
  await assertNoSymlinkAncestors(path);
  const stat = await fs.lstat(path);
  assertPrivateDirectory(stat, path);
  return stat;
}
async function assertSameDirectory(path: string, expected: { dev: number; ino: number }): Promise<void> {
  const current = await assertDirectory(path);
  if (!sameIdentity(current, expected)) throw new Error(`Directory replacement detected: ${path}`);
}
async function secureOpen(path: string, flags: number, mode = 0o600) {
  await assertNoSymlinkAncestors(path);
  const parent = dirname(path);
  const parentStat = await assertDirectory(parent);
  const before = await fs.lstat(path).catch(error => {
    if (isMissing(error)) return null;
    throw error;
  });
  const handle = await fs.open(path, flags | fsConstants.O_NOFOLLOW, mode);
  try {
    const fileStat = await handle.stat();
    if (!fileStat.isFile()) throw new Error(`Regular file expected: ${path}`);
    if (before && !sameIdentity(before, fileStat)) throw new Error(`File replacement detected: ${path}`);
    await assertSameDirectory(parent, parentStat);
    await assertNoSymlinkAncestors(path);
    return { handle, parentStat, fileStat };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}
async function readSecureFile(path: string, maxBytes: number): Promise<string> {
  const { handle, fileStat } = await secureOpen(path, fsConstants.O_RDONLY);
  try {
    if (fileStat.size > maxBytes) throw new Error(`File exceeds size limit: ${path}`);
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}
async function atomicWrite(path: string, content: string): Promise<void> {
  await assertNoSymlinkAncestors(path);
  const tmpPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  const { handle, parentStat, fileStat } = await secureOpen(tmpPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL);
  let renamed = false;
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    await assertSameDirectory(dirname(path), parentStat);
    await assertNoSymlinkAncestors(path);
    await fs.rename(tmpPath, path);
    renamed = true;
    await assertSameDirectory(dirname(path), parentStat);
    const persisted = await fs.lstat(path);
    if (!sameIdentity(fileStat, persisted)) throw new Error(`Unsafe checkpoint replacement detected: ${path}`);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    if (!renamed) await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}
async function ensureSessionDir(sessionId: string): Promise<string> {
  assertPosix();
  const base = handoffBaseDir();
  const dir = sessionDir(sessionId);
  await assertNoSymlinkAncestors(base);
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  await assertDirectory(base);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await assertDirectory(dir);
  return dir;
}
function assertScope(checkpoint: SessionCheckpoint, scope: SessionScope): void {
  if (!checkpoint.userId || !checkpoint.workspaceId) throw new Error('Checkpoint scope is missing');
  if (checkpoint.userId !== scope.userId || checkpoint.workspaceId !== scope.workspaceId) {
    throw new Error('Handoff access denied: user/workspace scope mismatch');
  }
}
function validateCheckpoint(value: unknown, sessionId: string, scope: SessionScope): SessionCheckpoint {
  const cp = value as SessionCheckpoint | null;
  const validArrays = cp && [
    cp.userRequirements, cp.completedTasks, cp.unverifiedClaims,
    cp.pendingOperations, cp.knownBlockers, cp.architecturalDecisions,
  ].every(Array.isArray);
  if (!cp || cp.schemaVersion !== HANDOFF_SCHEMA_VERSION || cp.sessionId !== sessionId ||
      !Number.isSafeInteger(cp.revision) || cp.revision < 1 || typeof cp.timestamp !== 'string' ||
      typeof cp.objective !== 'string' || typeof cp.nextActionableTask !== 'string' ||
      !validArrays || !cp.repositoryState || !Array.isArray(cp.repositoryState.changedFiles) ||
      !Array.isArray(cp.repositoryState.untrackedFiles) || !cp.commitIdentities ||
      !cp.verificationResults || !cp.evidenceReferences ||
      !cp.pendingOperations.every(op => op && typeof op.operationId === 'string' &&
        typeof op.toolName === 'string' && ['PENDING', 'COMPLETED', 'FAILED', 'UNKNOWN'].includes(op.status) &&
        typeof op.idempotent === 'boolean')) {
    throw new Error('Invalid checkpoint schema or integrity');
  }
  assertScope(cp, scope);
  return cp;
}

class SessionLock {
  private name = `${process.pid}-${randomUUID()}`;
  private locked = false;
  private lockDir: string;
  private contenderDir: string;
  constructor(private sessionId: string) {
    this.lockDir = lockPath(sessionDir(sessionId));
    this.contenderDir = join(this.lockDir, this.name);
  }
  private async contenders(): Promise<Array<{ name: string; active: boolean; alive: boolean }>> {
    const entries = await fs.readdir(this.lockDir, { withFileTypes: true });
    const result = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.released-')) continue;
      if (!entry.isDirectory() || !/^\d+-[a-f0-9-]{36}$/.test(entry.name)) throw new Error('Invalid lock contender');
      const dir = join(this.lockDir, entry.name);
      await assertNoSymlinkAncestors(dir);
      const activePath = join(dir, 'active');
      const active = await fs.lstat(activePath).then(stat => {
        if (stat.isSymbolicLink()) throw new Error('Symbolic link rejected');
        return true;
      }).catch(error => {
        if (isMissing(error)) return false;
        throw error;
      });
      const pid = Number(entry.name.split('-', 1)[0]);
      let alive = true;
      try { process.kill(pid, 0); } catch (error) {
        alive = (error as NodeJS.ErrnoException).code !== 'ESRCH';
      }
      result.push({ name: entry.name, active, alive });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }
  private async removeContender(name: string): Promise<void> {
    if (name !== this.name && !/^\d+-[a-f0-9-]{36}$/.test(name)) throw new Error('Invalid lock contender');
    const dir = join(this.lockDir, name);
    await assertNoSymlinkAncestors(dir);
    await fs.rm(dir, { recursive: true, force: true });
  }
  async acquire(timeoutMs = 15_000): Promise<boolean> {
    await ensureSessionDir(this.sessionId);
    await fs.mkdir(this.lockDir, { recursive: true, mode: 0o700 });
    await assertDirectory(this.lockDir);
    for (const name of await fs.readdir(this.lockDir)) {
      if (name.startsWith('.released-')) await fs.rm(join(this.lockDir, name), { recursive: true, force: true });
    }
    await fs.mkdir(this.contenderDir, { mode: 0o700 });
    const start = Date.now();
    try {
      while (Date.now() - start < timeoutMs) {
        const current = await this.contenders();
        const dead = current.filter(contender => !contender.alive);
        for (const contender of dead) await this.removeContender(contender.name);
        if (dead.length > 0) continue;
        const active = current.filter(contender => contender.active);
        if (active.length > 0) {
          if (active.some(contender => contender.name === this.name)) {
            await fs.unlink(join(this.contenderDir, 'active')).catch(() => {});
          }
        } else if (current[0]?.name === this.name) {
          const { handle } = await secureOpen(join(this.contenderDir, 'active'), fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL);
          await handle.close();
          const confirmed = (await this.contenders()).filter(contender => contender.active);
          if (confirmed.length === 1 && confirmed[0].name === this.name) {
            this.locked = true;
            return true;
          }
          await fs.unlink(join(this.contenderDir, 'active')).catch(() => {});
        }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    } catch {
      await this.release().catch(() => {});
      return false;
    }
    await this.release().catch(() => {});
    return false;
  }
  async release(): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.removeContender(this.name);
        this.locked = false;
        return;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    try {
      await fs.rename(this.contenderDir, join(this.lockDir, `.released-${this.name}`));
      this.locked = false;
    } catch (error) {
      throw new Error(`Failed to release session lock: ${String(error)}`);
    }
  }
}

export async function readCheckpoint(sessionId: string, scope: SessionScope): Promise<SessionCheckpoint | null> {
  const path = checkpointPath(sessionDir(sessionId));
  try {
    const parsed = JSON.parse(await readSecureFile(path, MAX_CHECKPOINT_BYTES)) as unknown;
    return validateCheckpoint(parsed, sessionId, scope);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
export async function writeCheckpoint(
  sessionId: string,
  checkpoint: Omit<SessionCheckpoint, 'schemaVersion' | 'revision' | 'timestamp'> & { revision?: number }
): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const dir = await ensureSessionDir(sessionId);
    const path = checkpointPath(dir);
    const existing = await readCheckpoint(sessionId, checkpoint);
    if (checkpoint.sessionId !== sessionId) return { success: false, error: 'Checkpoint session mismatch' };
    if (existing) {
      if (checkpoint.revision !== existing.revision) return { success: false, error: `Stale checkpoint revision: expected ${existing.revision}, received ${checkpoint.revision ?? 'none'}` };
      assertScope(existing, checkpoint);
    } else if (checkpoint.revision !== undefined) {
      return { success: false, error: 'Initial checkpoint cannot supply a revision' };
    } else {
      const residual = (await fs.readdir(dir)).filter(name => !['.lock', '.lock-recovery'].includes(name));
      if (residual.length > 0) return { success: false, error: 'Orphaned session state requires manual recovery' };
    }
    const revision = existing ? existing.revision + 1 : 1;
    const withMetadata = { ...checkpoint, schemaVersion: HANDOFF_SCHEMA_VERSION, timestamp: new Date().toISOString(), revision } as SessionCheckpoint;
    if (Buffer.byteLength(JSON.stringify(withMetadata)) > MAX_CHECKPOINT_BYTES) return { success: false, error: `Checkpoint exceeds ${MAX_CHECKPOINT_BYTES} bytes before redaction` };
    const fullCheckpoint = sanitizeCheckpoint(withMetadata);
    validateCheckpoint(fullCheckpoint, sessionId, checkpoint);
    const payload = JSON.stringify(fullCheckpoint, null, 2);
    if (Buffer.byteLength(payload) > MAX_CHECKPOINT_BYTES) return { success: false, error: `Checkpoint exceeds ${MAX_CHECKPOINT_BYTES} bytes` };
    await atomicWrite(path, payload);
    return { success: true, path, revision };
  } catch (error) {
    return { success: false, error: String(error) };
  } finally {
    await lock.release();
  }
}
export async function appendEvent(
  sessionId: string,
  event: Omit<SessionEvent, 'schemaVersion' | 'sessionId' | 'revision' | 'timestamp'>,
  scope: SessionScope,
): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const path = eventsPath(await ensureSessionDir(sessionId));
    const checkpoint = await readCheckpoint(sessionId, scope);
    if (!checkpoint) return { success: false, error: 'Cannot append an event without a checkpoint' };
    const fullEvent = sanitizeEvent({ ...event, schemaVersion: HANDOFF_SCHEMA_VERSION, sessionId, revision: checkpoint.revision, timestamp: new Date().toISOString() });
    const line = `${JSON.stringify(fullEvent)}\n`;
    if (Buffer.byteLength(line) > MAX_EVENT_BYTES) return { success: false, error: 'Event exceeds size limit' };
    const { handle, fileStat } = await secureOpen(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND);
    try {
      if (fileStat.size + Buffer.byteLength(line) > MAX_EVENTS_BYTES) return { success: false, error: 'Event log exceeds size limit' };
      await handle.writeFile(line, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    return { success: true, path, revision: checkpoint.revision };
  } catch (error) {
    return { success: false, error: String(error) };
  } finally {
    await lock.release();
  }
}
export async function readEvents(sessionId: string, scope: SessionScope): Promise<SessionEvent[]> {
  const checkpoint = await readCheckpoint(sessionId, scope);
  if (!checkpoint) return [];
  const path = eventsPath(sessionDir(sessionId));
  try {
    const content = await readSecureFile(path, MAX_EVENTS_BYTES);
    return content.split('\n').filter(Boolean).map(line => {
      const event = JSON.parse(line) as SessionEvent;
      if (event.schemaVersion !== HANDOFF_SCHEMA_VERSION || event.sessionId !== sessionId || !Number.isSafeInteger(event.revision) || !event.type || !event.payload) {
        throw new Error('Invalid event schema or integrity');
      }
      return event;
    });
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}
export async function writeHandoff(sessionId: string, seed: HandoffSeed, scope: SessionScope): Promise<StoreResult> {
  const lock = new SessionLock(sessionId);
  if (!await lock.acquire()) return { success: false, error: 'Could not acquire session lock' };
  try {
    const path = handoffPath(await ensureSessionDir(sessionId));
    const checkpoint = await readCheckpoint(sessionId, scope);
    if (!checkpoint) return { success: false, error: 'Cannot write a handoff without a checkpoint' };
    if (seed.sessionId !== sessionId || seed.checkpointRevision !== checkpoint.revision) return { success: false, error: 'Handoff checkpoint identity/revision mismatch' };
    if (Buffer.byteLength(seed.markdown) > MAX_HANDOFF_BYTES) return { success: false, error: 'Handoff exceeds size limit' };
    await atomicWrite(path, seed.markdown);
    return { success: true, path, revision: checkpoint.revision };
  } catch (error) {
    return { success: false, error: String(error) };
  } finally {
    await lock.release();
  }
}
const HANDOFF_TRIGGERS = new Set<HandoffTrigger>(['MANUAL_SWITCH', 'RATE_LIMIT', 'PROVIDER_FAILURE', 'CONTEXT_COMPACTION', 'INTERRUPTED_SESSION', 'SESSION_COMPLETION']);
export async function readHandoff(sessionId: string, scope: SessionScope): Promise<HandoffSeed | null> {
  const checkpoint = await readCheckpoint(sessionId, scope);
  if (!checkpoint) return null;
  try {
    const markdown = await readSecureFile(handoffPath(sessionDir(sessionId)), MAX_HANDOFF_BYTES);
    const header = markdown.match(/^\*\*Generated:\*\* ([^ ]+)  \|  \*\*Trigger:\*\* ([A-Z_]+)  \|  \*\*Revision:\*\* (\d+)$/m);
    if (!header || !HANDOFF_TRIGGERS.has(header[2] as HandoffTrigger) || !Number.isFinite(Date.parse(header[1]))) {
      throw new Error('Invalid handoff metadata');
    }
    const revision = Number(header[3]);
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > checkpoint.revision) throw new Error('Invalid handoff revision');
    return {
      schemaVersion: HANDOFF_SCHEMA_VERSION,
      sessionId,
      checkpointRevision: revision,
      generatedAt: header[1],
      trigger: header[2] as HandoffTrigger,
      markdown,
      estimatedTokens: Math.ceil(markdown.length / 4),
    };
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
export async function getLatestRevision(sessionId: string, scope: SessionScope): Promise<number> {
  return (await readCheckpoint(sessionId, scope))?.revision ?? 0;
}
export async function verifyIntegrity(sessionId: string, scope: SessionScope): Promise<{ valid: boolean; errors: string[] }> {
  try {
    if (!await readCheckpoint(sessionId, scope)) return { valid: false, errors: ['checkpoint.json: missing'] };
    await readEvents(sessionId, scope);
    return { valid: true, errors: [] };
  } catch (error) {
    return { valid: false, errors: [String(error)] };
  }
}
export async function listSessions(scope: SessionScope): Promise<string[]> {
  const base = handoffBaseDir();
  try {
    await assertDirectory(base);
    const entries = await fs.readdir(base, { withFileTypes: true });
    const ids = entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name);
    const scoped = await Promise.all(ids.map(async id => {
      try { return await readCheckpoint(id, scope) ? id : null; } catch { return null; }
    }));
    return scoped.filter((id): id is string => Boolean(id));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}
