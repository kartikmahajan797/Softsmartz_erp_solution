CREATE TABLE IF NOT EXISTS platform_tenants (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  gstin text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE platform_audit ADD COLUMN IF NOT EXISTS tenant_id text;
