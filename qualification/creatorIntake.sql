-- Run only after the draft migration on a new local database with API roles.
BEGIN;
SET LOCAL ROLE service_role;
INSERT INTO public.creator_applications(user_id,application) VALUES ('fixture-owner','{}');
DO $$
BEGIN
  BEGIN
    INSERT INTO public.creator_applications(user_id,application) VALUES ('fixture-owner','{}');
    RAISE EXCEPTION 'Duplicate accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.creator_applications SET status='approved',reviewed_by='fixture-owner',reviewed_at=now()
      WHERE user_id='fixture-owner';
    RAISE EXCEPTION 'Self approval accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.creator_applications SET application='{"tampered":true}' WHERE user_id='fixture-owner';
    RAISE EXCEPTION 'Payload changed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.creator_applications SET status='approved',reviewed_by='fixture-reviewer',reviewed_at=now()
    WHERE user_id='fixture-owner' AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Decision missing'; END IF;
  BEGIN
    UPDATE public.creator_applications SET status='declined' WHERE user_id='fixture-owner';
    RAISE EXCEPTION 'Second review accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only pending applications can be reviewed' THEN RAISE; END IF;
  END;
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.creator_applications;
    RAISE EXCEPTION 'Application exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.creator_applications(user_id,application) VALUES ('unauthenticated','{}');
    RAISE EXCEPTION 'Anonymous insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
ROLLBACK;
