BEGIN;
CREATE TABLE public.creator_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL UNIQUE CHECK (length(user_id) BETWEEN 1 AND 128),
  application jsonb NOT NULL CHECK (jsonb_typeof(application) = 'object' AND octet_length(application::text) <= 16384),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text,
  reviewed_at timestamptz,
  CHECK ((status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR
         (status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_by <> user_id AND reviewed_at IS NOT NULL))
);
CREATE INDEX creator_applications_pending ON public.creator_applications(created_at) WHERE status='pending';
ALTER TABLE public.creator_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creator_applications FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT(user_id,application), UPDATE(status,reviewed_by,reviewed_at)
  ON public.creator_applications TO service_role;
CREATE POLICY intake_service ON public.creator_applications FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Also bind terminal decisions at the database boundary, including roles that bypass RLS.
CREATE FUNCTION public.guard_creator_decision() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status <> 'pending' OR NEW.status = 'pending' THEN
    RAISE EXCEPTION 'Only pending applications can be reviewed';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_creator_decision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER creator_decision_once BEFORE UPDATE ON public.creator_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_creator_decision();
COMMIT;
