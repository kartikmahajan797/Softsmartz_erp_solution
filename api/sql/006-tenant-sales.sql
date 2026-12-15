-- Sales module data per tenant: customers, quotations, sales orders and delivery challans.
-- Each record is a JSON document; numbers are unique per tenant and kind.
CREATE TABLE IF NOT EXISTS tenant_sales_records (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('customer', 'quotation', 'order', 'delivery')),
  id text NOT NULL,
  number text NOT NULL,
  payload jsonb NOT NULL,
  created_by text REFERENCES tenant_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, id),
  UNIQUE (tenant_id, kind, number)
);
CREATE INDEX IF NOT EXISTS tenant_sales_records_tenant_kind_idx ON tenant_sales_records(tenant_id, kind, created_at DESC);
