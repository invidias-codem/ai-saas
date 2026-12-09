import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { runnerPolicyDigest, planIsolatedProbe, type RunnerPolicy, type ProbeCapture } from '@/lib/engineering-evidence/isolated-runner';
import { authenticateSupervisorReport, supervisorSigningBytes, validatePreStartInspection, type SupervisorPayload,
  type SupervisorTrust, type RuntimeInspection } from '@/lib/engineering-evidence/supervisor-transport';
import { verifierKeyFingerprint } from '@/lib/engineering-evidence/signed-attestation';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const now = 1796688000;
const keys = generateKeyPairSync('ed25519'), foreign = generateKeyPairSync('ed25519');
const pem = (pair: typeof keys) => pair.publicKey.export({type:'spki',format:'pem'}).toString();
const stdout = Buffer.from('trusted fixture response'), stderr = Buffer.alloc(0);
const policy: RunnerPolicy = {
  schemaVersion: 1, identity: {repository:'invidias-codem/ai-saas', repositoryId:'11',
    candidateCommitSha:'a'.repeat(40), workflowId:'22',workflowRunId:'33',jobId:'44',runAttempt:2},
  policyDigest:'b'.repeat(64),challenge:'c'.repeat(64),harnessDigest:'d'.repeat(64),
  imageManifestDigest:'e'.repeat(64),imageRepository:'local/lattice-candidate',
  memoryMiB:128,cpuMillis:500,pids:16,tmpMiB:8,timeoutMs:1000,maxOutputBytes:1024,
  probes:[{commandId:'probe-one',testId:'expected-response',challenge:'1'.repeat(64),
    argv:['--case','one'],expectedExitCode:0,expectedStdoutSha256:sha(stdout),expectedStderrSha256:sha(stderr)}],
};
const pin = runnerPolicyDigest(policy);
const probe = policy.probes[0];
const plan = planIsolatedProbe(policy,pin,probe.commandId,probe.testId);
const trust: SupervisorTrust = {
  supervisorId:'independent-supervisor',supervisorKeyId:verifierKeyFingerprint(pem(keys)),publicKeyPem:pem(keys),
  ownerId:'owner',ownerKeyId:'2'.repeat(64),verifierId:'verifier',verifierKeyId:'3'.repeat(64),
  implementerIds:['engineering-agent'],expectedImageConfigDigest:'4'.repeat(64),
  expectedEnvironmentDigest:'5'.repeat(64),sessionNotBefore:now-10,now,
};
const capture: ProbeCapture = {
  observation:{commandId:probe.commandId,testId:probe.testId,challenge:probe.challenge,planDigest:pin,
    instanceId:'6'.repeat(64),imageManifestDigest:policy.imageManifestDigest,harnessDigest:policy.harnessDigest,
    startedAt:now-4,completedAt:now-4,durationMs:200,exitCode:0,signal:null,termination:'EXITED',outputComplete:true},
  stdout,stderr,
};
const inspection: RuntimeInspection = {
  instanceId:capture.observation.instanceId,containerName:plan.containerName,
  imageManifestDigest:policy.imageManifestDigest,imageConfigDigest:trust.expectedImageConfigDigest,
  environmentDigest:trust.expectedEnvironmentDigest,rawInspectionDigest:'7'.repeat(64),inspectedAt:now-5,
  state:'created',rootless:true,cgroupVersion:2,cgroupDriver:'systemd',networkMode:'none',ipcMode:'none',
  pidNamespace:'private',privileged:false,readOnlyRoot:true,noNewPrivileges:true,seccompEnforcing:true,
  uid:65532,gid:65532,capDrop:['ALL'],capAdd:[],hostMountCount:0,volumeCount:0,deviceCount:0,publishedPortCount:0,
  healthcheckDisabled:true,restartPolicy:'no',tty:false,entrypoint:'/candidate/probe',argv:probe.argv,
  memoryMiB:128,memorySwapMiB:128,cpuMillis:500,pids:16,tmpMiB:8,tmpNoexec:true,tmpNosuid:true,tmpNodev:true,
};
const rec: SupervisorPayload['records'][number] = {
  inspection,observation:capture.observation,
  cleanup:{instanceId:inspection.instanceId,observedAt:now-3,rawCleanupDigest:'8'.repeat(64),
    containerAbsent:true,remainingProcesses:0,remainingMounts:0,remainingVolumes:0},
  stdoutSha256:sha(stdout),stderrSha256:sha(stderr),stdoutBytes:stdout.length,stderrBytes:0,
};
const payload: SupervisorPayload = {
  schemaVersion:1,audience:'lattice-evidence-supervisor',supervisorId:trust.supervisorId,
  supervisorKeyId:trust.supervisorKeyId,runnerPolicyDigest:pin,sessionChallenge:policy.challenge,
  issuedAt:now-1,expiresAt:now+60,records:[rec],
};
function signed(p = payload, pair = keys) {
  return {payload:p,algorithm:'Ed25519',signature:sign(null,supervisorSigningBytes(p),pair.privateKey).toString('base64url')};
}
const check = (e:unknown=signed(), captures=[capture], t=trust) => authenticateSupervisorReport(e,policy,pin,captures,t);
const withRecord = (r:typeof rec) => signed({...payload,records:[r]});

describe('EI-5E.2b.2a authenticated supervisor observations (synthetic)',()=>{
  it('authenticates exact captures and normalized configuration without qualifying isolation or granting authority',()=>{
    expect(check()).toMatchObject({authenticated:true,configurationMatched:true,liveIsolationQualified:false,
      provenanceQualified:false,replayConsumed:false,authorizationGranted:false,report:{tests:[{outcome:'PASSED'}]}});
  });
  it('rejects forgery with a different supervisor key',()=>{
    expect(check(signed(payload,foreign)).authenticated).toBe(false);
  });
  it('rejects post-signature modification',()=>{
    const e=signed();
    expect(check({...e,payload:{...payload,issuedAt:now}}).authenticated).toBe(false);
  });
  it('rejects overlap between supervisor, owner, verifier and implementer identities or keys',()=>{
    for(const t of [{...trust,ownerKeyId:trust.supervisorKeyId},{...trust,verifierKeyId:trust.supervisorKeyId},
      {...trust,ownerId:trust.supervisorId},{...trust,implementerIds:[trust.supervisorId]}])
      expect(check(signed(),[capture],t).authenticated).toBe(false);
  });
  it('rejects wrong session challenge, policy and supervisor identity',()=>{
    for(const changes of [{sessionChallenge:'f'.repeat(64)},{runnerPolicyDigest:'f'.repeat(64)},{supervisorId:'other'}])
      expect(check(signed({...payload,...changes})).authenticated).toBe(false);
  });
  it('rejects expired, future and excessive-lifetime envelopes',()=>{
    for(const changes of [{expiresAt:now},{issuedAt:now+1},{expiresAt:now+301}])
      expect(check(signed({...payload,...changes})).authenticated).toBe(false);
  });
  it('rejects output or exit-status substitution despite a valid signature',()=>{
    expect(check(signed(),[{...capture,stdout:Buffer.alloc(stdout.length)}]).authenticated).toBe(false);
    expect(check(signed(),[{...capture,observation:{...capture.observation,exitCode:7}}]).authenticated).toBe(false);
  });
  it('rejects missing, extra and duplicated captures and signed records',()=>{
    expect(check(signed(),[]).authenticated).toBe(false);
    expect(check(signed(),[capture,capture]).authenticated).toBe(false);
    expect(check(signed({...payload,records:[rec,rec]})).authenticated).toBe(false);
  });
  it.each([
    ['rootless',false],['privileged',true],['readOnlyRoot',false],['noNewPrivileges',false],
    ['seccompEnforcing',false],['uid',0],['gid',0],['hostMountCount',1],['volumeCount',1],
    ['deviceCount',1],['publishedPortCount',1],['healthcheckDisabled',false],['tty',true],
    ['memoryMiB',256],['memorySwapMiB',256],['cpuMillis',1000],['pids',32],['tmpMiB',16],
    ['tmpNoexec',false],['tmpNosuid',false],['tmpNodev',false],['capDrop',[]],['capAdd',['SYS_ADMIN']],
    ['argv',['--other']],['imageConfigDigest','f'.repeat(64)],['environmentDigest','f'.repeat(64)],
  ] as const)('denies signed configuration deviation: %s',(field,value)=>{
    // The fixture constructs an adversarial normalized record. Schema-valid but wrong
    // configurations must still fail policy comparison.
    const changed={...inspection,[field]:value} as RuntimeInspection;
    expect(check(withRecord({...rec,inspection:changed})).authenticated).toBe(false);
  });
  it('rejects stale or mismatched runtime instance and inspection timing',()=>{
    for(const changed of [{instanceId:'f'.repeat(64)},{inspectedAt:now-11},{inspectedAt:now-2}])
      expect(check(withRecord({...rec,inspection:{...inspection,...changed}})).authenticated).toBe(false);
  });
  it('rejects signed cleanup claims with residual resources',()=>{
    for(const changed of [{containerAbsent:false},{remainingProcesses:1},{remainingMounts:1},
      {remainingVolumes:1},{observedAt:now-5},{instanceId:'f'.repeat(64)}])
      expect(check(withRecord({...rec,cleanup:{...rec.cleanup,...changed}})).authenticated).toBe(false);
  });
  it('authenticates a genuine failed black-box result without converting it into a pass',()=>{
    const bytes=Buffer.from('FAIL');
    const e=withRecord({...rec,stdoutBytes:bytes.length,stdoutSha256:sha(bytes)});
    expect(check(e,[{...capture,stdout:bytes}])).toMatchObject({authenticated:true,
      report:{tests:[{outcome:'FAILED'}]},authorizationGranted:false});
  });
  it('does not claim durable replay consumption or receipt issuance',()=>{
    const e=signed();
    expect(check(e)).toEqual(check(e));
    expect(check(e)).not.toHaveProperty('receiptId');
    expect(check(e)).toMatchObject({replayConsumed:false,liveIsolationQualified:false});
  });
});

describe('pre-start inspection comparison',()=>{
  it('matches independently supplied exact configuration without granting launch authority',()=>{
    expect(validatePreStartInspection(policy,pin,probe.commandId,probe.testId,inspection,
      inspection.instanceId,trust)).toEqual({matched:true,authorizationGranted:false});
  });
  it('denies wrong instance, stale inspection and configuration drift before start',()=>{
    for(const i of [{...inspection,instanceId:'f'.repeat(64)},{...inspection,inspectedAt:now-11},
      {...inspection,privileged:true},{...inspection,healthcheckDisabled:false}])
      expect(validatePreStartInspection(policy,pin,probe.commandId,probe.testId,i,
        inspection.instanceId,trust)).toEqual({matched:false,authorizationGranted:false});
  });
});
