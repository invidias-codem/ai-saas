-- LOCPC-01 Minimal Qualification Schema (PostgreSQL-only)
-- Creates only the tables needed for database qualification tests.
-- Does NOT include Supabase-specific extensions (supabase_vault, etc.).
-- Classify results as PostgreSQL-only qualification.

-- Extensions available via apt postgresql-contrib
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Core schema tracking
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version VARCHAR(255) PRIMARY KEY,
  applied_at TIMESTAMPTZ DEFAULT NOW()
);

-- Workspaces
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'personal',
  status TEXT NOT NULL DEFAULT 'active',
  onboarding_state TEXT NOT NULL DEFAULT 'starter',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Conversations (with RLS for tenant isolation testing)
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id),
  title TEXT NOT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

-- RLS policy: only the owning clerk user can read their conversations.
-- Uses a session variable that the application sets; when unset (visitor),
-- RLS blocks all rows — proving tenant isolation at the database level.
CREATE POLICY IF NOT EXISTS app_user_isolation ON public.conversations
  FOR ALL USING (user_id = current_setting('app.clerk_user_id', true));

-- Messages
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'bot')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Subscriptions (entitlement schema)
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'free',
  stripe_status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Record this migration
INSERT INTO public.schema_migrations (version) VALUES ('locpc_01_minimal_schema')
  ON CONFLICT (version) DO NOTHING;
