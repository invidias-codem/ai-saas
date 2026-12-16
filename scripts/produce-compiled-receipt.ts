// scripts/produce-compiled-receipt.ts
// Produce a genuine COMPILED receipt for #550 Windows compilation workflow.
// Uses the Engineering Evidence verification infrastructure.

import { GitHubConnector } from '@/lib/engineering-evidence/github-connector';
import { VerificationPolicy } from '@/lib/engineering-evidence/receipts';
import { evidenceToVerificationRun, runToReceipt } from '@/lib/engineering-evidence/github-connector';
import { sha256Json } from '@/lib/research/contracts';

async function produceCompiledReceipt() {
  // Configuration - these should come from trusted secret store in production
  const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
  if (!GITHUB_TOKEN) {
    console.log('BLOCKED: GITHUB_TOKEN environment variable not available');
    console.log('Cannot fetch actual workflow evidence from GitHub API.');
    console.log('This is expected in local development environments.');
    console.log('To produce a genuine receipt, run with valid GITHUB_TOKEN in CI environment.');
    process.exit(0); // Exit cleanly with BLOCKED status
  }

  const connector = new GitHubConnector({
    repository: 'invidias-codem/ai-saas',
    auth: { token: GITHUB_TOKEN },
  });

  // Target workflow evidence
  const commitSha = '67fb0674efa58a9b3af5624fd450f77ff2d7feb9';
  const workflowRunId = '46144087210';
  const jobId = '140976202345';

  console.log('Fetching workflow evidence for commit:', commitSha);
  
  try {
    // Fetch workflow evidence
    const evidence = await connector.getWorkflowEvidence(commitSha);
    console.log('Workflow evidence retrieved:', {
      workflowName: evidence.workflowName,
      runId: evidence.runId,
      runNumber: evidence.runNumber,
      conclusion: evidence.conclusion,
      jobsCount: evidence.jobs.length,
      artifactsCount: evidence.artifacts.length,
    });

    // Verify this is the correct workflow run
    if (evidence.runId !== workflowRunId) {
      console.warn(`WARNING: Workflow run ID mismatch. Expected ${workflowRunId}, got ${evidence.runId}`);
    }

    // Define verification policy for COMPILED qualification
    const policy: VerificationPolicy = {
      policyId: 'lattice-native-compilation-v1',
      policyVersion: '1.0.0',
      requiredChecks: [
        'Rust setup',
        'Rust formatting', 
        'Rust Clippy',
        'Windows lifecycle and IPC permission tests',
        'Tauri native shell compilation',
      ],
      requiredCommands: [
        'cargo build --release --target x86_64-pc-windows-msvc',
        'cargo clippy --all-targets --all-features',
        'cargo fmt --all -- --check',
      ],
      requiredTests: [
        'Windows lifecycle tests',
        'IPC permission tests',
        'Tauri compilation',
      ],
      requiredArtifacts: [],
      requiredEnvironments: ['windows-latest'],
      allowedFeatureFlags: ['windows-ipc'],
      timeoutMs: 600000,
    };

    console.log('Verification policy:', {
      policyId: policy.policyId,
      requiredChecks: policy.requiredChecks.length,
      requiredCommands: policy.requiredCommands.length,
      requiredTests: policy.requiredTests.length,
    });

    // Produce verification run
    console.log('Producing verification run...');
    const run = await evidenceToVerificationRun(
      connector,
      evidence,
      policy,
      'github-actions-windows',
      '1.0.0',
      'github-actions-oidc',
    );

    console.log('Verification run produced:', {
      runId: run.runId,
      command: run.command,
      testIdentity: run.testIdentity,
      artifactDigest: run.artifactDigest,
      executionEnvironment: run.executionEnvironment,
      checkOutcomes: Object.keys(run.derivedCheckOutcomes).length,
    });

    // Produce receipt
    console.log('Producing receipt...');
    const receipt = runToReceipt(run, policy);

    console.log('Receipt produced:', {
      receiptId: receipt.receiptId,
      outcome: receipt.outcome,
      checkResults: Object.keys(receipt.checkResults).length,
      passedChecks: Object.values(receipt.checkResults).filter(c => c.passed).length,
      failedChecks: Object.values(receipt.checkResults).filter(c => !c.passed).length,
    });

    // Print check results detail
    console.log('\nCheck Results:');
    for (const [check, result] of Object.entries(receipt.checkResults)) {
      console.log(`  ${result.passed ? '✓' : '✗'} ${check}${result.reason ? ` - ${result.reason}` : ''}`);
    }

    // Output receipt as JSON
    console.log('\n=== RECEIPT JSON ===');
    console.log(JSON.stringify(receipt, null, 2));

    if (receipt.outcome !== 'PASSED') {
      console.error('\nERROR: Receipt outcome is FAILED');
      process.exit(1);
    }

    console.log('\nSUCCESS: COMPILED receipt produced for #550 Windows compilation workflow');
    console.log('Workflow: 46144087210');
    console.log('Job: 140976202345');
    console.log('Commit: 67fb0674efa58a9b3af5624fd450f77ff2d7feb9');
    console.log('Qualification: COMPILED');

  } catch (error) {
    console.error('ERROR producing receipt:', error);
    process.exit(1);
  }
}

produceCompiledReceipt();