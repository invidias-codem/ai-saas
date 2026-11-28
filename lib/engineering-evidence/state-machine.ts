// lib/engineering-evidence/state-machine.ts
// EI-5D: Hardened acceptance state machine.
//
// States:
//   DOCUMENTED → SOURCE_OBSERVED → IMPLEMENTED → COMPILED → BEHAVIOR_VERIFIED → SECURITY_QUALIFIED
// Terminal outcomes: PARTIAL, BLOCKED, CONTRADICTED
//
// Rules:
//   * Implementation agent may submit evidence but must not authorize its own
//     transition to SECURITY_QUALIFIED.
//   * Source inspection cannot substitute for runtime verification.
//   * A passing helper test cannot substitute for an integration test.
//   * A feature-disabled compilation cannot qualify a feature-enabled execution path.
//   * Direct transitions to SECURITY_QUALIFIED from PARTIAL/BLOCKED/CONTRADICTED
//     are rejected — the full qualification chain must be re-established.
//   * Contradiction records are protected — cannot be removed without new evidence.
//   * Stale qualification is invalidated when the candidate commit changes.
//   * Revocation is supported when new contradictory evidence appears.

import { AcceptanceStatus } from './contracts';

export interface TransitionInput {
  currentStatus: AcceptanceStatus;
  requestedStatus: AcceptanceStatus;
  submitterIdentity: string;
  implementerIdentity: string;
  evidenceProvided: boolean;
  runtimeVerified: boolean;
  isIntegrationTest: boolean;
  featureEnabled: boolean;
  compilationFeature: string | null;
  targetFeature: string | null;
  candidateChanged: boolean; // true if candidate commit changed since last qualification
  hasContradictions: boolean; // true if unresolved contradictory evidence exists
}

export interface TransitionResult {
  readonly allowed: boolean;
  readonly nextStatus?: AcceptanceStatus;
  readonly reason?: string;
}

// ── Stale qualification invalidation ───────────────────────────────────────

/**
 * When the candidate commit changes, any qualification at COMPILED or above
 * is invalidated. The claim must be re-verified against the new candidate.
 */
export function invalidateStaleQualification(
  currentStatus: AcceptanceStatus,
  candidateChanged: boolean,
): { readonly valid: boolean; readonly invalidatedStatus?: AcceptanceStatus } {
  if (!candidateChanged) {
    return { valid: true };
  }
  // COMPILED, BEHAVIOR_VERIFIED, SECURITY_QUALIFIED all depend on the exact
  // candidate commit. If it changed, they must be re-established.
  const invalidatable: AcceptanceStatus[] = [
    'COMPILED',
    'BEHAVIOR_VERIFIED',
    'SECURITY_QUALIFIED',
  ];
  if (invalidatable.includes(currentStatus)) {
    return {
      valid: false,
      invalidatedStatus: 'IMPLEMENTED', // drop back to last commit-independent state
    };
  }
  return { valid: true };
}

// ── Contradiction protection ───────────────────────────────────────────────

/**
 * Contradiction records cannot be removed without new evidence.
 * If unresolved contradictions exist, the claim cannot advance beyond
 * SOURCE_OBSERVED unless the contradictions are resolved.
 */
export function checkContradictions(
  currentStatus: AcceptanceStatus,
  requestedStatus: AcceptanceStatus,
  hasContradictions: boolean,
): { readonly allowed: boolean; readonly reason?: string } {
  if (!hasContradictions) {
    return { allowed: true };
  }
  // Contradictions block advancement beyond SOURCE_OBSERVED.
  const blockedStatuses: AcceptanceStatus[] = [
    'IMPLEMENTED',
    'COMPILED',
    'BEHAVIOR_VERIFIED',
    'SECURITY_QUALIFIED',
  ];
  if (blockedStatuses.includes(requestedStatus)) {
    return {
      allowed: false,
      reason: 'unresolved contradictory evidence blocks advancement beyond SOURCE_OBSERVED',
    };
  }
  return { allowed: true };
}

/**
 * Revoke a previously qualified decision when new contradictory evidence appears.
 * Drops the status back to DOCUMENTED (must re-establish from scratch).
 */
export function revokeQualification(currentStatus: AcceptanceStatus): AcceptanceStatus {
  if (currentStatus === 'SECURITY_QUALIFIED') {
    return 'DOCUMENTED';
  }
  return currentStatus;
}

// ── Transition validation ──────────────────────────────────────────────────

export function canTransition(input: TransitionInput): TransitionResult {
  const {
    currentStatus,
    requestedStatus,
    submitterIdentity,
    implementerIdentity,
    evidenceProvided,
    runtimeVerified,
    isIntegrationTest,
    featureEnabled,
    compilationFeature,
    targetFeature,
    candidateChanged,
    hasContradictions,
  } = input;

  // ── Rule: Stale qualification invalidation ──
  const stale = invalidateStaleQualification(currentStatus, candidateChanged);
  if (!stale.valid) {
    return {
      allowed: false,
      reason: `candidate commit changed; ${currentStatus} qualification invalidated. Re-verify at ${stale.invalidatedStatus}`,
    };
  }

  // ── Rule: Contradiction protection ──
  const contradictionCheck = checkContradictions(
    currentStatus,
    requestedStatus,
    hasContradictions,
  );
  if (!contradictionCheck.allowed) {
    return { allowed: false, reason: contradictionCheck.reason };
  }

  // ── Rule: SECURITY_QUALIFIED cannot be self-approved by the implementer ──
  if (
    requestedStatus === 'SECURITY_QUALIFIED' &&
    submitterIdentity === implementerIdentity
  ) {
    return {
      allowed: false,
      reason: 'self-approved security qualification: implementer cannot authorize its own SECURITY_QUALIFIED transition',
    };
  }

  // ── Rule: Direct transitions to SECURITY_QUALIFIED from PARTIAL/BLOCKED/CONTRADICTED rejected ──
  // The full qualification chain must be re-established.
  if (requestedStatus === 'SECURITY_QUALIFIED') {
    const directFrom: AcceptanceStatus[] = ['PARTIAL', 'BLOCKED', 'CONTRADICTED'];
    if (directFrom.includes(currentStatus)) {
      return {
        allowed: false,
        reason: `direct transition from ${currentStatus} to SECURITY_QUALIFIED is not allowed; full qualification chain must be re-established`,
      };
    }
    // SECURITY_QUALIFIED must come from BEHAVIOR_VERIFIED only.
    if (currentStatus !== 'BEHAVIOR_VERIFIED') {
      return {
        allowed: false,
        reason: `SECURITY_QUALIFIED requires prior BEHAVIOR_VERIFIED, not ${currentStatus}`,
      };
    }
  }

  // ── Rule: Forward-only transitions ──
  const allowedFrom: AcceptanceStatus[] = (() => {
    switch (currentStatus) {
      case 'DOCUMENTED':
        return ['SOURCE_OBSERVED', 'PARTIAL', 'BLOCKED', 'CONTRADICTED'];
      case 'SOURCE_OBSERVED':
        return ['IMPLEMENTED', 'PARTIAL', 'BLOCKED', 'CONTRADICTED'];
      case 'IMPLEMENTED':
        return ['COMPILED', 'PARTIAL', 'BLOCKED', 'CONTRADICTED'];
      case 'COMPILED':
        return ['BEHAVIOR_VERIFIED', 'PARTIAL', 'BLOCKED', 'CONTRADICTED'];
      case 'BEHAVIOR_VERIFIED':
        return ['SECURITY_QUALIFIED', 'PARTIAL', 'BLOCKED', 'CONTRADICTED'];
      case 'PARTIAL':
        return ['IMPLEMENTED', 'COMPILED', 'BEHAVIOR_VERIFIED', 'BLOCKED', 'CONTRADICTED'];
      case 'BLOCKED':
        return ['DOCUMENTED', 'SOURCE_OBSERVED', 'IMPLEMENTED', 'COMPILED', 'BEHAVIOR_VERIFIED', 'CONTRADICTED'];
      case 'CONTRADICTED':
        return ['DOCUMENTED', 'SOURCE_OBSERVED', 'IMPLEMENTED', 'COMPILED', 'BEHAVIOR_VERIFIED'];
      case 'SECURITY_QUALIFIED':
        return []; // terminal
    }
  })();

  if (!allowedFrom.includes(requestedStatus)) {
    return {
      allowed: false,
      reason: `invalid transition: ${currentStatus} → ${requestedStatus}`,
    };
  }

  // ── Rule: Evidence must be provided for any forward transition ──
  if (requestedStatus !== 'PARTIAL' && requestedStatus !== 'BLOCKED' && requestedStatus !== 'CONTRADICTED') {
    if (!evidenceProvided) {
      return {
        allowed: false,
        reason: `evidence required for transition to ${requestedStatus}`,
      };
    }
  }

  // ── Rule: Source inspection cannot substitute for runtime verification ──
  if (requestedStatus === 'BEHAVIOR_VERIFIED' || requestedStatus === 'SECURITY_QUALIFIED') {
    if (!runtimeVerified) {
      return {
        allowed: false,
        reason: `runtime verification required for ${requestedStatus}; source inspection alone is insufficient`,
      };
    }
  }

  // ── Rule: A passing helper test cannot substitute for an integration test ──
  if (requestedStatus === 'BEHAVIOR_VERIFIED' || requestedStatus === 'SECURITY_QUALIFIED') {
    if (!isIntegrationTest) {
      return {
        allowed: false,
        reason: `integration test required for ${requestedStatus}; helper tests do not qualify`,
      };
    }
  }

  // ── Rule: A feature-disabled compilation cannot qualify a feature-enabled execution path ──
  if (requestedStatus === 'COMPILED' || requestedStatus === 'BEHAVIOR_VERIFIED' || requestedStatus === 'SECURITY_QUALIFIED') {
    if (targetFeature !== null && compilationFeature === null) {
      return {
        allowed: false,
        reason: `feature-disabled compilation cannot qualify feature-enabled path: target=${targetFeature}, compiled=disabled`,
      };
    }
    if (targetFeature !== null && compilationFeature !== targetFeature) {
      return {
        allowed: false,
        reason: `compilation feature mismatch: compiled with ${compilationFeature}, target is ${targetFeature}`,
      };
    }
    if (!featureEnabled && targetFeature !== null) {
      return {
        allowed: false,
        reason: `feature ${targetFeature} is disabled; cannot qualify feature-enabled path`,
      };
    }
  }

  return { allowed: true, nextStatus: requestedStatus };
}

/** Check whether a claim can advance from its current status to SECURITY_QUALIFIED. */
export function canQualifySecurity(input: {
  submitterIdentity: string;
  implementerIdentity: string;
  currentStatus: AcceptanceStatus;
  evidenceProvided: boolean;
  runtimeVerified: boolean;
  isIntegrationTest: boolean;
  featureEnabled: boolean;
  compilationFeature: string | null;
  targetFeature: string | null;
  candidateChanged: boolean;
  hasContradictions: boolean;
}): TransitionResult {
  return canTransition({
    ...input,
    requestedStatus: 'SECURITY_QUALIFIED' as AcceptanceStatus,
  });
}
