-- WVG-01A: Dispatch tracking for video generation jobs.
-- Adds fields to record dispatch attempts, timestamps, and sanitized failure
-- classifications so the completion pipeline is observable and recoverable.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.video_generation_jobs
  ADD COLUMN IF NOT EXISTS dispatch_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_dispatch_at timestamptz,
  ADD COLUMN IF NOT EXISTS dispatch_error_class text,
  ADD COLUMN IF NOT EXISTS dispatch_error_message text,
  ADD COLUMN IF NOT EXISTS dispatch_lease_token uuid,
  ADD COLUMN IF NOT EXISTS dispatch_lease_expires_at timestamptz;

COMMENT ON COLUMN public.video_generation_jobs.dispatch_attempts IS
  'Number of times dispatch to the completion worker has been attempted.';
COMMENT ON COLUMN public.video_generation_jobs.last_dispatch_at IS
  'Timestamp of the most recent dispatch attempt.';
COMMENT ON COLUMN public.video_generation_jobs.dispatch_error_class IS
  'Sanitized error class from the last failed dispatch (e.g. TRIGGER_UNAVAILABLE, NETWORK_ERROR).';
COMMENT ON COLUMN public.video_generation_jobs.dispatch_error_message IS
  'Sanitized, non-secret error message from the last failed dispatch.';
COMMENT ON COLUMN public.video_generation_jobs.dispatch_lease_token IS
  'Atomic lease token to prevent concurrent duplicate dispatch.';
COMMENT ON COLUMN public.video_generation_jobs.dispatch_lease_expires_at IS
  'Expiry of the dispatch lease; expired leases may be claimed by another worker.';

CREATE INDEX IF NOT EXISTS video_jobs_undispatched ON public.video_generation_jobs
  (created_at) WHERE trigger_run_id IS NULL AND prediction_id IS NOT NULL
    AND status IN ('starting', 'processing', 'persisting');

COMMIT;
