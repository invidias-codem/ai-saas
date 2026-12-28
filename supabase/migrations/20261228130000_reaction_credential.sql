-- Only the credential selector is stored. NULL preserves the original video
-- provider for all earlier jobs, including reactions submitted before rollout.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.video_generation_jobs
  ADD COLUMN reaction_credential text
  CHECK (reaction_credential IN ('gif', 'shared'));
COMMIT;
