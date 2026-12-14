-- Super-admin console data: everything the platform console shows lives here (no client-side seed data).

CREATE TABLE IF NOT EXISTS platform_invoices (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  number text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_invoices_tenant_id_idx ON platform_invoices(tenant_id);
CREATE SEQUENCE IF NOT EXISTS platform_invoice_number_seq START 1;

CREATE TABLE IF NOT EXISTS platform_support_grants (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_support_grants_tenant_id_idx ON platform_support_grants(tenant_id);

CREATE TABLE IF NOT EXISTS platform_support_sessions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  grant_id text NOT NULL REFERENCES platform_support_grants(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_support_sessions_tenant_id_idx ON platform_support_sessions(tenant_id);

-- Staff can be invited before they have a password; track their second factor.
ALTER TABLE platform_staff ADD COLUMN IF NOT EXISTS two_factor text NOT NULL DEFAULT 'totp';
ALTER TABLE platform_staff ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE platform_staff DROP CONSTRAINT IF EXISTS platform_staff_status_check;
ALTER TABLE platform_staff ADD CONSTRAINT platform_staff_status_check CHECK (status IN ('active', 'disabled', 'invited'));
