-- AI module data per tenant: agents, calls, enquiries, call campaigns, automations, tasks and settings.
CREATE TABLE IF NOT EXISTS tenant_ai_records (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('agent', 'call', 'enquiry', 'campaign', 'automation', 'task', 'settings')),
  id text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, id)
);
CREATE INDEX IF NOT EXISTS tenant_ai_records_kind_idx ON tenant_ai_records(tenant_id, kind, created_at DESC);
-- Webhooks from the phone provider only carry the call id, so it has to be unique across tenants.
CREATE UNIQUE INDEX IF NOT EXISTS tenant_ai_calls_id_idx ON tenant_ai_records(id) WHERE kind = 'call';
