-- Company-level settings, audit trail and outgoing messages, plus record kinds added to sales and finance.

-- One JSON document per settings area (approval rules, document templates, notifications, company profile).
CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key IN ('approval_rules', 'templates', 'notifications', 'company')),
  payload jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);

-- Append-only audit trail. Each entry carries the hash of the one before it, so a gap or edit shows up.
CREATE TABLE IF NOT EXISTS tenant_audit (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  at timestamptz NOT NULL,
  user_id text,
  user_name text NOT NULL,
  role text NOT NULL,
  ip text NOT NULL DEFAULT '',
  device text NOT NULL DEFAULT '',
  module text NOT NULL,
  action text NOT NULL,
  doc text,
  summary text NOT NULL,
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  prev_hash text NOT NULL,
  hash text NOT NULL,
  PRIMARY KEY (tenant_id, seq)
);
CREATE OR REPLACE FUNCTION tenant_audit_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The audit trail cannot be changed';
END $$;
-- Deletes are left alone so that removing a tenant still cascades.
DROP TRIGGER IF EXISTS tenant_audit_no_update ON tenant_audit;
CREATE TRIGGER tenant_audit_no_update BEFORE UPDATE ON tenant_audit FOR EACH ROW EXECUTE FUNCTION tenant_audit_no_update();

-- Messages waiting to go out by WhatsApp, SMS or email. dedupe_key stops the same reminder going twice.
CREATE TABLE IF NOT EXISTS tenant_outbox (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email')),
  recipient text NOT NULL,
  subject text NOT NULL DEFAULT '',
  body text NOT NULL,
  doc text,
  dedupe_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (tenant_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS tenant_outbox_due_idx ON tenant_outbox(next_attempt_at) WHERE status IN ('queued', 'sending');

ALTER TABLE tenant_sales_records DROP CONSTRAINT IF EXISTS tenant_sales_records_kind_check;
ALTER TABLE tenant_sales_records ADD CONSTRAINT tenant_sales_records_kind_check
  CHECK (kind IN ('customer', 'quotation', 'order', 'delivery', 'price_list'));
ALTER TABLE tenant_finance_records DROP CONSTRAINT IF EXISTS tenant_finance_records_kind_check;
ALTER TABLE tenant_finance_records ADD CONSTRAINT tenant_finance_records_kind_check
  CHECK (kind IN ('invoice', 'receipt', 'payment', 'credit_note', 'debit_note', 'eway', 'tally_run'));
