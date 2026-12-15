-- Plan catalogue edits from the super-admin console (price and included modules).
-- A plan with no row here uses the built-in defaults in src/entitlements.ts.
CREATE TABLE IF NOT EXISTS platform_plans (
  key text PRIMARY KEY CHECK (key IN ('starter', 'growth', 'pro')),
  monthly integer NOT NULL CHECK (monthly > 0),
  features jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
