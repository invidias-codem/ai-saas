// EI-5E.2b.0: real subprocess observation for fixed, trusted fixtures only.
// Not a general command runner, sandbox, signer, or provider attestation.
// Never execute candidate code or give a child access to signing credentials.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { ArtifactManifest, ArtifactBytes, ExecutionObservation } from './structured-execution';

const probes = {
  pass: 'process.stdout.write("lattice-fixture-v1");',
  fail: 'process.exit(7);',
  timeout: 'setInterval(() => {}, 1000);',
  overflow: 'process.stdout.write("x".repeat(131072));',
  signal: 'process.kill(process.pid, "SIGTERM");',
  environment: 'process.stdout.write(String(Object.keys(process.env).length));',
} as const;
export type FixtureProbe = keyof typeof probes;
const MAX_OUTPUT = 64 * 1024;
const MAX_ARTIFACTS = 64;
const MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;
type CommandObservation = ExecutionObservation['commands'][number];
type ArtifactInput = { readonly artifactId: string; readonly expectedSize: number; readonly expectedSha256: string;
  readonly stream: AsyncIterable<Uint8Array> };

export interface FixtureObservation {
  readonly command: CommandObservation;
  readonly signal: NodeJS.Signals | null;
  readonly durationMs: number;
  readonly stdoutDigest: string | null;
  readonly outputComplete: boolean;
  readonly stdoutSize: number;
  readonly stderrSize: number;
  readonly artifact: ArtifactBytes | null;
  readonly provenance: 'fixed-trusted-fixture-only';
  readonly authorizationGranted: false;
}

export async function observeFixture(probe: FixtureProbe, timeoutMs = 3000): Promise<FixtureObservation> {
  if (!Object.prototype.hasOwnProperty.call(probes, probe) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 25 || timeoutMs > 10000 ||
      !['linux', 'darwin'].includes(process.platform)) throw new Error('unsupported fixture request');
  const directory = await mkdtemp(join(tmpdir(), 'lattice-evidence-'));
  try {
    const argv = [process.execPath, '-e', probes[probe]];
    const startedAt = Math.floor(Date.now() / 1000);
    const start = performance.now();
    return await new Promise<FixtureObservation>((resolve, reject) => {
      const child = spawn(argv[0], argv.slice(1), {
        // Next.js augments ProcessEnv with required NODE_ENV; Node spawn accepts
        // an empty environment at runtime. Do not inherit process.env.
        cwd: directory, shell: false, env: {} as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let stdoutSize = 0, stderrSize = 0;
      let timedOut = false, exceeded = false, spawnError = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
      child.on('error', () => { spawnError = true; });
      child.stdout.on('data', (data: Buffer) => {
        stdoutSize += data.length;
        if (stdoutSize + stderrSize > MAX_OUTPUT) { exceeded = true; child.kill('SIGKILL'); return; }
        if (!exceeded) chunks.push(Buffer.from(data));
      });
      child.stderr.on('data', (data: Buffer) => {
        stderrSize += data.length;
        if (stdoutSize + stderrSize > MAX_OUTPUT) { exceeded = true; child.kill('SIGKILL'); }
      });
      child.once('close', (exitCode, signal) => {
        clearTimeout(timer);
        const completedAt = Math.floor(Date.now() / 1000);
        if (completedAt < startedAt) { reject(new Error('fixture clock reversed')); return; }
        const outcome = exceeded || spawnError ? 'ERROR' : timedOut ? 'TIMEOUT' :
          signal !== null || exitCode === null ? 'ERROR' : exitCode === 0 ? 'PASSED' : 'FAILED';
        const bytes = Buffer.concat(chunks);
        resolve({
          command: { commandId: 'fixture-' + probe, stepNumber: 1, argv, startedAt, completedAt,
            outcome, exitCode },
          signal, durationMs: Math.ceil(performance.now() - start),
          stdoutDigest: exceeded || spawnError || timedOut || signal !== null ? null : createHash('sha256').update(bytes).digest('hex'),
          outputComplete: !exceeded && !spawnError && !timedOut && signal === null,
          stdoutSize, stderrSize,
          artifact: outcome === 'PASSED' ? { artifactId: 'fixture-stdout', bytes } : null,
          provenance: 'fixed-trusted-fixture-only', authorizationGranted: false,
        });
      });
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

/**
 * Collect bytes from protected-host streams after a separate provenance check.
 * This does not establish provider run/job/attempt association. The source
 * must be independently acquired, deadline-bounded and cancellable by its host.
 * Preflight all declared sizes before opening streams; enforce actual limits.
 */
export async function collectArtifactBytes(inputs: readonly ArtifactInput[]): Promise<{
  manifest: ArtifactManifest; artifacts: ArtifactBytes[]; authorizationGranted: false;
}> {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_ARTIFACTS) throw new Error('invalid artifact count');
  let declared = 0;
  const seen = new Set<string>();
  for (const item of inputs) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/.test(item.artifactId) ||
        seen.has(item.artifactId) || !Number.isInteger(item.expectedSize) || item.expectedSize < 0 ||
        (declared += item.expectedSize) > MAX_ARTIFACT_BYTES || !/^[a-f0-9]{64}$/.test(item.expectedSha256)) {
      throw new Error('invalid artifact declaration');
    }
    seen.add(item.artifactId);
  }
  const artifacts: ArtifactBytes[] = [];
  const manifest: ArtifactManifest = { schemaVersion: 1, artifacts: [] };
  for (const item of inputs) {
    let size = 0;
    const hash = createHash('sha256');
    const chunks: Buffer[] = [];
    let chunkCount = 0;
    for await (const data of item.stream) {
      if (++chunkCount > 65536) throw new Error('artifact stream chunk limit exceeded');
      if (!(data instanceof Uint8Array) || data.byteLength === 0 || (size += data.byteLength) > item.expectedSize) {
        throw new Error('artifact stream exceeds declared size');
      }
      const copy = Buffer.from(data);
      hash.update(copy); chunks.push(copy);
    }
    const digest = hash.digest('hex');
    if (size !== item.expectedSize || digest !== item.expectedSha256) throw new Error('artifact bytes mismatch');
    artifacts.push({ artifactId: item.artifactId, bytes: Buffer.concat(chunks) });
    manifest.artifacts.push({ artifactId: item.artifactId, sha256: digest, sizeBytes: size });
  }
  return { manifest, artifacts, authorizationGranted: false };
}
