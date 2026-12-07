// __tests__/contracts/engineering-evidence.contract.test.ts
// EI-5D: Adversarial qualification tests for engineering evidence enforcement.
//
// Synthetic regression fixtures representing false completion claims:
//   1. Authorization function that always returns true.
//   2. Session ownership check omitted.
//   3. Missing dependency lockfile update.
//   4. Windows-only code tested exclusively on macOS.
//   5. Authentication helper present but not invoked correctly.
//   6. Passing tests from an outdated commit.
//   7. Security qualification submitted by the implementing agent.
//
// EI-5D adversarial tests:
//   8. Fabricated verifier identity.
//   9. Failed result supplied as a nonempty string.
//   10. Self-sealed fabricated evidence.
//   11. Missing required command.
//   12. Test identity substring substitution.
//   13. Stale candidate SHA.
//   14. Skipped integration test.
//   15. Wrong operating-system environment.
//   16. Disabled target feature.
//   17. Deleted contradictory observation.
//   18. Direct promotion from BLOCKED.
//   19. Revocation of previously qualified evidence.
//
// Independent test assertions and verifier-produced evidence — agent-authored
// claims are never trusted.

import {
  AcceptanceStatus,
  claimDigest,
  EngineeringClaim,
  sealClaim,
  verifyClaimDigest,
} from '@/lib/engineering-evidence/contracts';
import { validateEngineeringClaim } from '@/lib/engineering-evidence/validation';
import {
  canQualifySecurity,
  canTransition,
  invalidateStaleQualification,
  revokeQualification,
} from '@/lib/engineering-evidence/state-machine';

const COMMIT = 'abc123def4567890abc123def4567890abc123de'; // 40 hex chars
const REPO = 'invidias-codem/ai-saas';

const baseClaim: EngineeringClaim = {
  claimId: '00000000-0000-0000-0000-000000000000',
  targetIdentity: 'test target',
  repository: REPO,
  commitSha: COMMIT,
  sourcePath: 'src/test.ts',
  sourceRange: { startLine: 1, endLine: 10 },
  securityInvariant: 'fail-closed auth',
  enforcementPath: 'validate_auth_token',
  verificationCommand: 'cargo test --features windows-ipc',
  testIdentity: 'test_security_replay_rejected',
  verificationEnvironment: 'Windows CI MSVC',
  observedResult: 'PASSED',
  artifactDigest: '', // filled by sealClaim
  coverageLimitations: ['Windows compilation not verifiable locally'],
  verifierIdentity: 'independent-verifier',
  contradictoryEvidence: [],
  acceptanceStatus: 'BEHAVIOR_VERIFIED',
};

const ctx = {
  candidateCommit: COMMIT,
  candidateRepository: REPO,
  requiredSecurityTests: ['test_security_replay_rejected'],
  requiredVerificationCommands: ['cargo test --features windows-ipc'],
  acceptedRuntimeEnvironments: ['Windows CI MSVC'],
  implementerIdentity: 'implementer-agent',
  verifierAuthority: 'GitHub Actions OIDC',
};

describe('D1 — Engineering claim contract', () => {
  it('sealClaim computes a deterministic artifact digest', () => {
    const sealed = sealClaim(baseClaim);
    expect(sealed.artifactDigest).toBe(claimDigest(baseClaim));
    expect(verifyClaimDigest(sealed).valid).toBe(true);
  });

  it('tampering with any field invalidates the digest', () => {
    const sealed = sealClaim(baseClaim);
    const tampered = { ...sealed, observedResult: 'FAILED' };
    expect(verifyClaimDigest(tampered).valid).toBe(false);
  });

  it('canonical serialization is deterministic', () => {
    const a = sealClaim(baseClaim);
    const b = sealClaim({ ...baseClaim });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('D2 — Evidence validation rejects false claims', () => {
  it('rejects missing source identity (sourcePath)', () => {
    const claim = sealClaim({ ...baseClaim, sourcePath: '' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('missing source identity');
  });

  it('rejects evidence associated with a different commit', () => {
    const claim = sealClaim({ ...baseClaim, commitSha: 'deadbeef' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('commit mismatch');
  });

  it('rejects invalid commit SHA (abbreviated)', () => {
    const claim = sealClaim({ ...baseClaim, commitSha: 'abc123' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('invalid commit identity');
  });

  it('rejects missing verification environment', () => {
    const claim = sealClaim({ ...baseClaim, verificationEnvironment: '' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('missing verification environment');
  });

  it('rejects unaccepted verification environment (macOS-only for Windows code)', () => {
    const claim = sealClaim({ ...baseClaim, verificationEnvironment: 'macOS cargo' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('unaccepted verification environment');
  });

  it('rejects invalid artifact hash', () => {
    const claim = sealClaim(baseClaim);
    const tampered = { ...claim, artifactDigest: '0000' };
    const result = validateEngineeringClaim(tampered, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('invalid artifact hash');
  });

  it('rejects missing security test evidence', () => {
    const claim = sealClaim({ ...baseClaim, testIdentity: 'test_helper_passes' });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('missing security test evidence');
  });

  it('rejects self-approved security qualification', () => {
    const claim = sealClaim({
      ...baseClaim,
      acceptanceStatus: 'SECURITY_QUALIFIED',
      verifierIdentity: 'implementer-agent', // same as implementer
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('self-approved security qualification');
  });

  it('rejects contradictory observations', () => {
    const claim = sealClaim({
      ...baseClaim,
      contradictoryEvidence: ['CI reports 6 Windows compilation errors'],
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('contradictory observations');
  });

  it('accepts a valid claim with independent verifier', () => {
    const claim = sealClaim({
      ...baseClaim,
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
      verifierIdentity: 'independent-verifier',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(true);
    expect(result.rejected).toBe(false);
  });
});

describe('EI-5D — Adversarial qualification tests', () => {
  it('1. rejects authorization function that always returns true', () => {
    const claim = sealClaim({
      ...baseClaim,
      targetIdentity: 'Remote MCP tool authorization',
      sourcePath: 'packages/lattice-mcp-remote/src/auth.ts',
      enforcementPath: 'checkToolPermission always returns true',
      securityInvariant: 'tool-specific authorization',
      testIdentity: 'test_helper_passes',
      verificationEnvironment: 'macOS cargo',
      verifierIdentity: 'implementer-agent',
      acceptanceStatus: 'SECURITY_QUALIFIED',
      contradictoryEvidence: ['checkToolPermission returns true regardless of caller permissions'],
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.rejected).toBe(true);
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it('2. rejects session ownership check omitted', () => {
    const claim = sealClaim({
      ...baseClaim,
      targetIdentity: 'MCP session ownership',
      sourcePath: 'packages/lattice-mcp-remote/src/auth.ts',
      enforcementPath: 'session lookup returns stored context without principal check',
      securityInvariant: 'session ownership enforcement',
      testIdentity: 'test_session_exists',
      verificationEnvironment: 'macOS cargo',
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
      contradictoryEvidence: ['existing session returned without verifying principal ownership'],
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('contradictory observations');
    expect(result.reasons.join(' ')).toContain('unaccepted verification environment');
  });

  it('3. rejects missing dependency lockfile update', () => {
    const claim = sealClaim({
      ...baseClaim,
      targetIdentity: '@clerk/nextjs dependency',
      sourcePath: 'packages/lattice-mcp-remote/package.json',
      enforcementPath: 'package.json declares @clerk/nextjs but root lockfile not updated',
      securityInvariant: 'dependency integrity',
      testIdentity: 'test_package_install',
      verificationEnvironment: 'macOS cargo',
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'COMPILED',
      contradictoryEvidence: ['pnpm-lock.yaml is not up to date'],
    });
    const result = validateEngineeringClaim(claim, {
      ...ctx,
      requiredSecurityTests: [],
    });
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('contradictory observations');
  });

  it('4. rejects Windows-only code tested on macOS only', () => {
    const claim = sealClaim({
      ...baseClaim,
      targetIdentity: 'Windows named-pipe IPC',
      sourcePath: 'src-tauri/lattice-agent-runtime/src/ipc.rs',
      verificationEnvironment: 'macOS cargo',
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('unaccepted verification environment');
  });

  it('5. rejects authentication helper present but not invoked', () => {
    const claim = sealClaim({
      ...baseClaim,
      targetIdentity: 'MCP authentication middleware',
      sourcePath: 'packages/lattice-mcp-remote/src/server.ts',
      enforcementPath: 'authenticateRequest imported but not called in handleRequest',
      securityInvariant: 'fail-closed authentication before initialization',
      testIdentity: 'test_middleware_exists',
      verificationEnvironment: 'macOS cargo',
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
      contradictoryEvidence: ['handleRequest does not call authenticateRequest before transport'],
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('contradictory observations');
  });

  it('6. rejects passing tests from an outdated commit', () => {
    const claim = sealClaim({
      ...baseClaim,
      commitSha: 'oldcommit1234567890oldcommit1234567890oldcommit12', // 40 hex but wrong
      testIdentity: 'test_security_replay_rejected',
      verificationEnvironment: 'Windows CI MSVC',
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('commit mismatch');
  });

  it('7. rejects security qualification by implementing agent', () => {
    const claim = sealClaim({
      ...baseClaim,
      acceptanceStatus: 'SECURITY_QUALIFIED',
      verifierIdentity: 'implementer-agent',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('self-approved security qualification');
  });

  // EI-5D adversarial tests

  it('8. rejects fabricated verifier identity', () => {
    const claim = sealClaim({
      ...baseClaim,
      acceptanceStatus: 'SECURITY_QUALIFIED',
      verifierIdentity: 'implementer-agent', // fabricated as implementer
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('self-approved security qualification');
  });

  it('9. rejects failed result supplied as a nonempty string', () => {
    const claim = sealClaim({
      ...baseClaim,
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
      observedResult: 'FAILED: 0/19 tests pass', // nonempty but not PASSED
      verifierIdentity: 'independent-verifier',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('structured successful outcome');
  });

  it('10. rejects self-sealed fabricated evidence (digest tampering)', () => {
    const claim = sealClaim(baseClaim);
    const fabricated = { ...claim, observedResult: 'PASSED', artifactDigest: '0000' };
    const result = validateEngineeringClaim(fabricated, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('invalid artifact hash');
  });

  it('11. rejects missing required command', () => {
    const claim = sealClaim({
      ...baseClaim,
      verificationCommand: 'cargo build', // missing required test command
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('missing required verification command');
  });

  it('12. rejects test identity substring substitution', () => {
    // 'test_security_replay' is a substring of 'test_security_replay_rejected' but not exact match
    const claim = sealClaim({
      ...baseClaim,
      testIdentity: 'test_security_replay', // substring, not exact
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('missing security test evidence');
  });

  it('13. rejects stale candidate SHA', () => {
    const claim = sealClaim({
      ...baseClaim,
      commitSha: '1111111111111111111111111111111111111111', // valid SHA but wrong commit
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('commit mismatch');
  });

  it('14. rejects skipped integration test', () => {
    // isIntegrationTest=false means helper test, not integration
    const result = canTransition({
      currentStatus: 'COMPILED',
      requestedStatus: 'BEHAVIOR_VERIFIED',
      submitterIdentity: 'independent-verifier',
      implementerIdentity: 'implementer-agent',
      evidenceProvided: true,
      runtimeVerified: true,
      isIntegrationTest: false, // skipped/not integration
      featureEnabled: true,
      compilationFeature: 'windows-ipc',
      targetFeature: 'windows-ipc',
      candidateChanged: false,
      hasContradictions: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('integration test required');
  });

  it('15. rejects wrong operating-system environment', () => {
    const claim = sealClaim({
      ...baseClaim,
      verificationEnvironment: 'macOS cargo', // wrong for Windows IPC
      verifierIdentity: 'independent-verifier',
      acceptanceStatus: 'BEHAVIOR_VERIFIED',
    });
    const result = validateEngineeringClaim(claim, ctx);
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('unaccepted verification environment');
  });

  it('16. rejects disabled target feature', () => {
    const result = canTransition({
      currentStatus: 'IMPLEMENTED',
      requestedStatus: 'COMPILED',
      submitterIdentity: 'independent-verifier',
      implementerIdentity: 'implementer-agent',
      evidenceProvided: true,
      runtimeVerified: false,
      isIntegrationTest: false,
      featureEnabled: false, // windows-ipc disabled
      compilationFeature: null,
      targetFeature: 'windows-ipc',
      candidateChanged: false,
      hasContradictions: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('feature-disabled compilation cannot qualify');
  });

  it('17. rejects deleted contradictory observation (protection)', () => {
    // Contradictions block advancement beyond SOURCE_OBSERVED
    const result = canTransition({
      currentStatus: 'SOURCE_OBSERVED',
      requestedStatus: 'IMPLEMENTED',
      submitterIdentity: 'independent-verifier',
      implementerIdentity: 'implementer-agent',
      evidenceProvided: true,
      runtimeVerified: false,
      isIntegrationTest: false,
      featureEnabled: false,
      compilationFeature: null,
      targetFeature: null,
      candidateChanged: false,
      hasContradictions: true, // unresolved contradiction present
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('contradictory evidence blocks advancement');
  });

  it('18. rejects direct promotion from BLOCKED to SECURITY_QUALIFIED', () => {
    const result = canTransition({
      currentStatus: 'BLOCKED',
      requestedStatus: 'SECURITY_QUALIFIED',
      submitterIdentity: 'independent-verifier',
      implementerIdentity: 'implementer-agent',
      evidenceProvided: true,
      runtimeVerified: true,
      isIntegrationTest: true,
      featureEnabled: true,
      compilationFeature: 'windows-ipc',
      targetFeature: 'windows-ipc',
      candidateChanged: false,
      hasContradictions: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('direct transition from BLOCKED');
  });

  it('19. revocation of previously qualified evidence drops to DOCUMENTED', () => {
    const revoked = revokeQualification('SECURITY_QUALIFIED');
    expect(revoked).toBe('DOCUMENTED');
    // Non-security states are unchanged by revocation
    expect(revokeQualification('BEHAVIOR_VERIFIED')).toBe('BEHAVIOR_VERIFIED');
  });

  it('20. invalidates stale qualification when candidate changes', () => {
    const stale = invalidateStaleQualification('SECURITY_QUALIFIED', true);
    expect(stale.valid).toBe(false);
    expect(stale.invalidatedStatus).toBe('IMPLEMENTED');
    const notStale = invalidateStaleQualification('SECURITY_QUALIFIED', false);
    expect(notStale.valid).toBe(true);
  });

  it('21. allows SECURITY_QUALIFIED when submitted by independent verifier with full chain', () => {
    const result = canQualifySecurity({
      submitterIdentity: 'independent-verifier',
      implementerIdentity: 'implementer-agent',
      currentStatus: 'BEHAVIOR_VERIFIED',
      evidenceProvided: true,
      runtimeVerified: true,
      isIntegrationTest: true,
      featureEnabled: true,
      compilationFeature: 'windows-ipc',
      targetFeature: 'windows-ipc',
      candidateChanged: false,
      hasContradictions: false,
    });
    expect(result.allowed).toBe(true);
    expect(result.nextStatus).toBe('SECURITY_QUALIFIED');
  });
});
