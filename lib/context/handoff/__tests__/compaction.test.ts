import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { compactSessionContext } from '../compactionCli';
import {
  initializeSession,
  onCheckpoint,
  onToolStart,
  resetActiveSession,
} from '../lifecycle';
import { readCheckpoint, readHandoff } from '../seedStore';

const execute = promisify(execFile);
const scope = { userId: 'cli-user', workspaceId: 'cli-workspace' };
const original = { ...process.env };
let root: string;

beforeEach(async () => {
  resetActiveSession();
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'shs-compaction-')));
  process.env.LATTICE_HANDOFF_DIR = join(root, 'handoffs');
  process.env.LATTICE_SESSION_ID = 'cli-session';
  process.env.LATTICE_USER_ID = scope.userId;
  process.env.LATTICE_WORKSPACE_ID = scope.workspaceId;
  delete process.env.LATTICE_COMPACTING;
});

afterEach(async () => {
  resetActiveSession();
  for (const key of ['LATTICE_HANDOFF_DIR', 'LATTICE_SESSION_ID', 'LATTICE_USER_ID', 'LATTICE_WORKSPACE_ID', 'LATTICE_COMPACTING']) {
    const value = original[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(root, { recursive: true, force: true });
});

test('compaction preserves structured state and deduplicates the same context', async () => {
  await initializeSession('cli-session', scope.workspaceId, 'Active objective', 'Unresolved task', scope.userId);
  await onCheckpoint({
    userRequirements: ['required'],
    completedTasks: ['verified task'],
    verificationResults: { suite: { passed: 11, failed: 0, details: 'verified' } },
  });
  await onToolStart('op-pending', 'external.mutate', { id: 1 }, false);
  resetActiveSession();
  const contextFile = join(root, 'context.json');
  const summaryFile = join(root, 'summary.json');
  await fs.writeFile(contextFile, 'raw current context');

  await compactSessionContext(contextFile, summaryFile);
  const first = await readCheckpoint('cli-session', scope);
  expect(first?.objective).toBe('Active objective');
  expect(first?.nextActionableTask).toBe('Unresolved task');
  expect(first?.userRequirements).toEqual(['required']);
  expect(first?.completedTasks).toEqual(['verified task']);
  expect(first?.verificationResults.suite.passed).toBe(11);
  expect(first?.pendingOperations[0].status).toBe('UNKNOWN');
  expect(first?.unverifiedClaims.join('\n')).toContain('raw current context');
  expect(await readHandoff('cli-session', scope)).not.toBeNull();

  await compactSessionContext(contextFile, summaryFile);
  const second = await readCheckpoint('cli-session', scope);
  expect(second?.revision).toBe(first?.revision);
  const summary = JSON.parse(await fs.readFile(summaryFile, 'utf8'));
  expect(summary.duplicate).toBe(true);
  expect(summary.checkpoint_revision).toBe(first?.revision);
});

test('stale handoff metadata cannot certify a compaction retry', async () => {
  const contextFile = join(root, 'context.json');
  const summaryFile = join(root, 'summary.json');
  await fs.writeFile(contextFile, 'raw current context');
  await compactSessionContext(contextFile, summaryFile);
  const first = await readCheckpoint('cli-session', scope);
  const handoff = await readHandoff('cli-session', scope);

  const session = await initializeSession('cli-session', scope.workspaceId, 'ignored', 'ignored', scope.userId);
  await onCheckpoint({ nextActionableTask: 'New unresolved obligation' });
  resetActiveSession();
  await fs.writeFile(
    join(root, 'handoffs', 'cli-session', 'HANDOFF.md'),
    handoff!.markdown.replace(/\*\*Revision:\*\* \d+/, '**Revision:** 1'),
  );

  await compactSessionContext(contextFile, summaryFile);
  const second = await readCheckpoint('cli-session', scope);
  const summary = JSON.parse(await fs.readFile(summaryFile, 'utf8'));
  expect(second!.revision).toBeGreaterThan(first!.revision + 1);
  expect(second?.nextActionableTask).toBe('New unresolved obligation');
  expect(summary.duplicate).toBe(false);
  expect(summary.checkpoint_revision).toBe(second?.revision);
  expect(session.checkpoint.nextActionableTask).toBe('New unresolved obligation');
});

test('disabled network prompts cannot fabricate local context', async () => {
  const file = join(root, 'no-prompt.json');
  await expect(execute('bash', ['lib/cli/orchestrator.sh', 'prompt', 'hello'], {
    cwd: process.cwd(), env: { ...process.env, LATTICE_CONTEXT_FILE: file },
  })).rejects.toMatchObject({ code: 1 });
  await expect(fs.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('orchestrator flushes only after successful SHS compaction at the existing threshold', async () => {
  const home = join(root, 'home');
  const contextFile = join(root, 'context.json');
  const fakeBin = join(root, 'bin');
  await fs.mkdir(home, { recursive: true });
  await fs.mkdir(fakeBin, { recursive: true });
  await fs.writeFile(contextFile, 'existing context');
  const curl = join(fakeBin, 'curl');
  await fs.writeFile(curl, '#!/usr/bin/env bash\nprintf "data: hello\\n\\n"\n', { mode: 0o755 });

  await execute('bash', ['lib/cli/orchestrator.sh', 'checkpoint', 'hello'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PATH: `${fakeBin}${delimiter}${process.env.PATH}`,
      LATTICE_HOME: home,
      LATTICE_CONTEXT_FILE: contextFile,
      LATTICE_CONTEXT_BUDGET_BYTES: '100',
      LATTICE_CONTEXT_HIGH_WATER: '1',
    },
    timeout: 30_000,
  });

  await expect(fs.lstat(contextFile)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(`${contextFile}.bak`, 'utf8')).toContain('existing context');
  expect(await fs.readFile(`${contextFile}.bak`, 'utf8')).toContain('hello');
  const summary = JSON.parse(await fs.readFile(join(home, 'context.summary.json'), 'utf8'));
  expect(summary.session_id).toBe('cli-session');
  expect(summary.handoff).toBeUndefined();
  expect((await readHandoff('cli-session', scope))?.markdown).toContain('SESSION HANDOFF');
  expect(await readCheckpoint('cli-session', scope)).not.toBeNull();
});

test('checkpoint failure and recursive compaction preserve existing context', async () => {
  const home = join(root, 'home');
  const contextFile = join(root, 'context.json');
  const fakeBin = join(root, 'bin');
  const blockedStore = join(root, 'not-a-directory');
  await fs.mkdir(home, { recursive: true });
  await fs.mkdir(fakeBin, { recursive: true });
  await fs.writeFile(contextFile, 'existing context');
  await fs.writeFile(blockedStore, 'file blocks handoff directory');
  const curl = join(fakeBin, 'curl');
  await fs.writeFile(curl, '#!/usr/bin/env bash\nprintf "data: hello\\n\\n"\n', { mode: 0o755 });

  await expect(execute('bash', ['lib/cli/orchestrator.sh', 'checkpoint', 'hello'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PATH: `${fakeBin}${delimiter}${process.env.PATH}`,
      LATTICE_HOME: home,
      LATTICE_CONTEXT_FILE: contextFile,
      LATTICE_CONTEXT_BUDGET_BYTES: '100',
      LATTICE_CONTEXT_HIGH_WATER: '1',
      LATTICE_HANDOFF_DIR: blockedStore,
    },
    timeout: 30_000,
  })).rejects.toMatchObject({ code: 1 });
  expect(await fs.readFile(contextFile, 'utf8')).toContain('existing context');
  await expect(fs.lstat(`${contextFile}.bak`)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.lstat(join(home, 'context.summary.json'))).rejects.toMatchObject({ code: 'ENOENT' });

  await expect(execute('bash', ['lib/cli/orchestrator.sh', 'compact', contextFile, join(home, 'summary.json')], {
    cwd: process.cwd(),
    env: { ...process.env, LATTICE_COMPACTING: '1' },
    timeout: 30_000,
  })).rejects.toMatchObject({ code: 1 });
  expect(await fs.readFile(contextFile, 'utf8')).toContain('existing context');
});
