# WEX-PWA-01 — discovery slice handoff

Baseline: 046ac98808ca2da96d80129f04e9e9b94cea25f0.
Scope: isolated homepage/client-only change. This is not the entire WEX-PWA-01 program.

## What changed

- Locale home enables a Weaver-specific hero in MineralLaunch; the existing /launch presentation uses its original default. Existing workflow, builder links, footer, theme and workspace entry remain.
- WeaverDiscovery offers deterministic pulse, tap/hold/swipe, controls, name/color/geometry/intensity, optional procedural sound and browser-supported vibration, browser-local storage, export/import preview and native browser sharing where supported.
- lib/weaver/personalization.ts ports the WEX-NATIVE-01 version-1 pure engine (no model, network or native package dependency).
- Reuse InstallButton and the existing home InstallProvider. No changes to public manifest, identity, scope, service worker, proxy, billing, API or security policy.

## Evidence and limitations

The exact committed personalization core blob SHA is 22bda3bff9c1b4f2f1492b7cd3c19856a60cf022. The reviewer reconstructed this exact blob from the attached native reference (comment-only changes), confirmed git hash-object equality, compiled the reference core with TypeScript 5.8.3 and ran the reference Node tests: 12 passed, 0 failed. These cover core and native-reference storage abstraction, not the browser adapter. The new Jest tests are committed but not executed in this environment. Full app build, lint, CI, browser and physical-device checks are pending. No Juice invocation or live device testing is claimed. Implementation uses prior approved pulse concept and existing brand tokens. No actual sub-agent delegation was performed.

Browser localStorage is cosmetic and browser-scoped, not account-synced. The interface clearly labels this. Existing malformed stored data is not overwritten until the user explicitly resets. Import is size-limited and allowlisted, previewed, and disables sound/vibration before apply. No private data/authority is imported or exported. Browser storage eviction and cross-tab edits remain to qualify.

The new free discovery code has no model/API calls; the existing whole-page network behavior has not been instrumented. Existing premium/guest policies are unchanged and must be independently checked before release. Do not claim new premium enforcement. Vision, speech, compute and inference are not enabled by the prototype.

## Remaining acceptance

- Run pnpm typecheck, lint, build, complete required tests and new Jest suite; test existing homepage source contracts and /launch regression.
- Mobile widths 320–430, desktop, keyboard, reduced-motion, actual Safari standalone, Android, local storage error, import validation, sound playback, no inference network requests.
- Existing PWA manifest currently launches /dashboard. Keep it for this slice; separately qualify a launch-target migration and installed-user behavior with direct workspace access. Full offline cold reload not implemented. Do not cache authenticated content or introduce conflicting service workers.
- Review current trusted commercial enforcement before changing guest or premium access.
- Review design fidelity, Juice refinement if available, and actual physical device behavior. iOS Safari custom haptics unavailable.

Rollback: revert the isolated PR after review if merged later; no schema/data changes. No merge or production deploy authorized by this slice.
