-- Only for psql connected to a new, disposable local weaver_test cluster.
-- Run as the cluster creator with pristine roles. No pre-existing wallets or users.
\set ON_ERROR_STOP on
DO $guard$ BEGIN
 IF current_database() <> 'weaver_test' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1'
    OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') THEN
    RAISE EXCEPTION 'Requires empty disposable loopback database';
 END IF;
END $guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE EXTENSION "uuid-ossp";
CREATE TABLE public.workspaces(id uuid PRIMARY KEY, user_id text NOT NULL);
CREATE TABLE public.conversations(
    id uuid PRIMARY KEY, user_id text NOT NULL, workspace_id uuid REFERENCES public.workspaces(id),
    is_deleted boolean DEFAULT false, is_archived boolean DEFAULT false
);

-- Minimum DDL from migration_supporter_system, migration_monetization and migration_atomic_credits.
-- 1. Supporter Credits (The User's "Wallet")
CREATE TABLE IF NOT EXISTS public.supporter_credits (
    user_id TEXT PRIMARY KEY,
    credit_balance INTEGER DEFAULT 10, -- 10 Free credits for everyone
    is_supporter BOOLEAN DEFAULT false, -- True if they have donated at least once
    total_donated_usd DECIMAL(10,2) DEFAULT 0.00,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TYPE credit_transaction_type AS ENUM ('PURCHASE', 'USAGE', 'BONUS', 'REFUND', 'MANUAL_ADJUSTMENT');

CREATE TABLE IF NOT EXISTS public.credit_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id TEXT NOT NULL REFERENCES public.supporter_credits(user_id),
    amount INTEGER NOT NULL, -- Positive for add, negative for spend
    transaction_type credit_transaction_type NOT NULL,
    description TEXT,
    metadata JSONB DEFAULT '{}'::jsonb, -- Store Ko-fi Transaction ID, Job ID, etc.
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Add idempotency_key to credit_transactions if it doesn't exist
ALTER TABLE public.credit_transactions
ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_credit_transactions_idempotency
ON public.credit_transactions(idempotency_key);


\ir ../supabase/migrations/20261109000000_conversation_continuity.sql
\ir ../migration_reservation_credits.sql
\ir ../migration_wek01b2_durable_admission.sql
