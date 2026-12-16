// lib/context/handoff/seedGenerator.ts
// SHS-0: Deterministic handoff seed generation from structured state.
// No LLM calls. Pure transformation.

import {
  SessionCheckpoint,
  SessionEvent,
  HandoffSeed,
  HandoffTrigger,
  HANDOFF_SCHEMA_VERSION,
} from './contracts';

const DEFAULT_TOKEN_BUDGET = 2000;
const RECENT_MESSAGE_LIMIT = 20;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function truncateToBudget(text: string, budget: number): string {
  const tokens = estimateTokens(text);
  if (tokens <= budget) return text;
  const targetLength = Math.floor(text.length * budget / tokens);
  const truncated = text.slice(0, targetLength);
  const lastNewline = truncated.lastIndexOf('\n');
  return lastNewline > targetLength * 0.8 ? truncated.slice(0, lastNewline) + '\n...[truncated]' : truncated + '...[truncated]';
}

function section(title: string): string { return `## ${title}\n`; }
function bullets(items: string[]): string {
  if (items.length === 0) return '_none_\n';
  return items.map(i => `- ${i}`).join('\n') + '\n';
}
function kvpairs(obj: Record<string, string>): string {
  if (Object.keys(obj).length === 0) return '_none_\n';
  return Object.entries(obj).map(([k, v]) => `- **${k}**: ${v}`).join('\n') + '\n';
}
function formatVerification(results: Record<string, { passed: number; failed: number; details: string }>): string {
  if (Object.keys(results).length === 0) return '_none_\n';
  return Object.entries(results).map(([k, v]) =>
    `- **${k}**: ${v.passed} passed, ${v.failed} failed — ${v.details}`
  ).join('\n') + '\n';
}
function formatPendingOps(ops: SessionCheckpoint['pendingOperations']): string {
  if (ops.length === 0) return '_none_\n';
  return ops.map(op =>
    `- **${op.toolName}** (${op.status}): ${op.operationId} — started ${op.startedAt}${op.error ? ` — ERROR: ${op.error}` : ''}`
  ).join('\n') + '\n';
}

export function generateHandoffMarkdown(
  checkpoint: SessionCheckpoint,
  eventsSinceCheckpoint: SessionEvent[],
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
  trigger: HandoffTrigger,
): string {
  const sections: string[] = [];

  sections.push(`# SESSION HANDOFF — ${checkpoint.sessionId}`);
  sections.push('');
  sections.push(`**Generated:** ${new Date().toISOString()}  |  **Trigger:** ${trigger}  |  **Revision:** ${checkpoint.revision}`);
  sections.push(`**Schema:** v${HANDOFF_SCHEMA_VERSION}  |  **Checkpoint:** ${checkpoint.timestamp}`);
  sections.push('');

  sections.push(section('Objective'));
  sections.push(checkpoint.objective + '\n');

  sections.push(section('User Requirements'));
  sections.push(bullets(checkpoint.userRequirements));

  sections.push(section('Completed Tasks'));
  sections.push(bullets(checkpoint.completedTasks));

  sections.push(section('Repository State'));
  const rs = checkpoint.repositoryState;
  sections.push(`- **Repository:** ${rs.repo}`);
  sections.push(`- **Branch:** ${rs.branch}`);
  sections.push(`- **HEAD:** ${rs.head}`);
  sections.push(`- **Changed Files:** ${rs.changedFiles.length > 0 ? rs.changedFiles.join(', ') : '_none_'}`);
  sections.push(`- **Untracked Files:** ${rs.untrackedFiles.length > 0 ? rs.untrackedFiles.join(', ') : '_none_'}`);
  sections.push('');

  sections.push(section('Commit Identities'));
  sections.push(kvpairs(checkpoint.commitIdentities));

  sections.push(section('Verification Results'));
  sections.push(formatVerification(checkpoint.verificationResults));

  sections.push(section('Unverified Claims'));
  sections.push(bullets(checkpoint.unverifiedClaims));

  sections.push(section('Pending Operations'));
  sections.push(formatPendingOps(checkpoint.pendingOperations));

  sections.push(section('Known Blockers'));
  sections.push(bullets(checkpoint.knownBlockers));

  sections.push(section('Architectural Decisions'));
  sections.push(bullets(checkpoint.architecturalDecisions));

  sections.push(section('Next Actionable Task'));
  sections.push(checkpoint.nextActionableTask + '\n');

  sections.push(section('Evidence References'));
  sections.push(kvpairs(checkpoint.evidenceReferences));

  if (eventsSinceCheckpoint.length > 0) {
    sections.push(section('Events Since Checkpoint'));
    sections.push(eventsSinceCheckpoint.map(e => `- [${e.timestamp}] ${e.type}: ${JSON.stringify(e.payload)}`).join('\n') + '\n');
  }

  if (recentMessages.length > 0) {
    sections.push(section('Recent Context'));
    sections.push(recentMessages.slice(-RECENT_MESSAGE_LIMIT).map(m =>
      `- **${m.role}** (${m.timestamp}): ${m.content.slice(0, 200)}${m.content.length > 200 ? '...' : ''}`
    ).join('\n') + '\n');
  }

  sections.push(section('Constraints'));
  sections.push(`- No unauthorized merges or deployments`);
  sections.push(`- Windows IPC remains default-off`);
  sections.push(`- Remote MCP remains unavailable publicly`);
  sections.push(`- Verify repository state before mutation`);
  sections.push(`- Do not repeat completed investigations`);
  sections.push('');

  sections.push('---');
  sections.push('*This handoff seed is temporary working context, not independent proof or authorization.*');

  return sections.join('\n');
}

export function generateHandoffSeed(
  checkpoint: SessionCheckpoint,
  allEvents: SessionEvent[],
  recentMessages: Array<{ role: string; content: string; timestamp: string }>,
  trigger: HandoffTrigger,
  tokenBudget = DEFAULT_TOKEN_BUDGET,
): HandoffSeed {
  const eventsSinceCheckpoint = allEvents.filter(e => e.revision > checkpoint.revision);
  let markdown = generateHandoffMarkdown(checkpoint, eventsSinceCheckpoint, recentMessages, trigger);
  const estimatedTokens = estimateTokens(markdown);
  if (estimatedTokens > tokenBudget) {
    markdown = truncateToBudget(markdown, tokenBudget);
  }
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    sessionId: checkpoint.sessionId,
    checkpointRevision: checkpoint.revision,
    generatedAt: new Date().toISOString(),
    trigger,
    markdown,
    estimatedTokens: estimateTokens(markdown),
  };
}