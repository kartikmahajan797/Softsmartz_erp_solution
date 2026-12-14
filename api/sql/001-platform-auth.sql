CREATE TABLE IF NOT EXISTS platform_staff (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin', 'onboarding', 'support', 'billing')),
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz
);

CREATE TABLE IF NOT EXISTS platform_login_challenges (
  token_hash text PRIMARY KEY,
  staff_id text NOT NULL REFERENCES platform_staff(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE IF NOT EXISTS platform_sessions (
  token_hash text PRIMARY KEY,
  staff_id text NOT NULL REFERENCES platform_staff(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS platform_sessions_staff_id_idx ON platform_sessions(staff_id);
CREATE INDEX IF NOT EXISTS platform_login_challenges_expires_at_idx ON platform_login_challenges(expires_at);

CREATE TABLE IF NOT EXISTS platform_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  staff_id text REFERENCES platform_staff(id) ON DELETE SET NULL,
  tenant_id text,
  action text NOT NULL,
  detail text NOT NULL
);
