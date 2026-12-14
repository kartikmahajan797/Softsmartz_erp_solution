-- Tenant user accounts, managed from the super-admin console.
-- role 'owner' is the tenant's super admin (Owner / Admin); every tenant keeps at least one active owner.

CREATE TABLE IF NOT EXISTS tenant_users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('owner', 'manager', 'production', 'store', 'accountant', 'sales')),
  password_hash text,
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  password_set_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_users_tenant_id_idx ON tenant_users(tenant_id);

CREATE TABLE IF NOT EXISTS tenant_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES tenant_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS tenant_sessions_user_id_idx ON tenant_sessions(user_id);

ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS password_set_at timestamptz;

-- Backfill: every existing tenant's owner becomes its first user (no password until one is set).
INSERT INTO tenant_users (id, tenant_id, name, email, role, status)
SELECT 'tu_' || substr(md5(t.id), 1, 12), t.id, t.payload->'owner'->>'name', lower(t.payload->'owner'->>'email'), 'owner', 'invited'
FROM platform_tenants t
ON CONFLICT DO NOTHING;
