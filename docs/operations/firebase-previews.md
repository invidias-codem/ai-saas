# Firebase Hosting previews

## Deployment ownership

Vercel previews the Next.js application. Firebase Hosting publishes the static public directory for genie-ai-1ca85. The default branch still deploys its live channel through firebase-hosting-merge.yml. This change does not alter production, Cloud Functions, Firestore, or the normal build checks.

On an internal, non-Dependabot pull request, check every changed path, including the old path on renames. Request a two-day Firebase preview only for public/**, .firebaserc or firebase.json. Fail the check if GitHub returns an incomplete diff. Vercel continues to cover application changes such as #654. A change to the asset generator alone can be validated by the application build but does not request a separate static preview.

The dependency review workflow keeps the patch/minor and major review rules. It now waits for the existing CI run for the same PR and commit, and checks the current head before acting. It does not run proposed code with privileged credentials or publish a Firebase channel. If CI fails, changes or times out, review the PR manually.

## Cleanup

Merging the cleanup workflow or updating its implementation on main starts a sweep of the existing site. Closing or merging a same-repository PR checks just that number. The first run can recover previews created under the previous workflow. No installation or key changes are needed if the existing Hosting service account has list, get and delete permissions.

The workflow runs the script from main and uses GitHub read permissions. The existing Firebase credential is passed only to Google's authentication action. The script uses a short-lived Hosting access token. It never reads application data.

A delete requires an expiring preview on the configured site, an exact match to the PR number and sanitized branch suffix produced by the pinned Firebase action and CLI, and a closed PR whose head and base repos both match. A read just before deletion checks the channel revision and PR state again. Live, permanent, unrecognized, open, forked, renamed and unverified channels are preserved. The two services do not provide an atomic cross-service check. A missing preview is harmless. Failures are reported in the job summary.

## Operate and verify

1. After merge, inspect **Actions → Clean Firebase Hosting previews**. Check the listed, eligible, deleted, skipped and failed counts. A passing test job alone does not prove a channel was deleted.
2. For an inventory on demand, choose **Run workflow** on main with **apply** unchecked. To retry a missed cleanup, inspect the inventory first, then select **apply**. This applies to all matching closed PRs. A deletion deactivates the preview URL. Reopening the PR and triggering a qualifying preview can create a new URL.
3. If the service returns 403, check the existing service account's Hosting permissions. Do not widen roles automatically. If all channels belong to active PRs, wait for expiration. Avoid deleting another team's preview to make space.
4. For an older app-only PR such as #654, update the branch from main after this workflow lands. Check that hosting_changes passes, build_and_preview skips, and CI and Vercel pass. Rerunning an old workflow retains its old definition.
5. Confirm a static change still receives a preview. Close that PR and confirm its channel disappears. Run a report again to verify. To stop cleanup, disable **Clean Firebase Hosting previews** in Actions. Disabling cleanup does not restore a deleted URL.

Run the offline tests with `node --test scripts/hosting/cleanup.test.mjs`. They use synthetic responses and never call Firebase or GitHub.
