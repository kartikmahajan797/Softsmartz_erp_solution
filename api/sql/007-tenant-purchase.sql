-- Purchase module data per tenant: vendors, requisitions, RFQs, purchase orders, goods receipts and bills.
CREATE TABLE IF NOT EXISTS tenant_purchase_records (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('vendor', 'requisition', 'rfq', 'order', 'receipt', 'bill')),
  id text NOT NULL,
  number text NOT NULL,
  payload jsonb NOT NULL,
  created_by text REFERENCES tenant_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, id),
  UNIQUE (tenant_id, kind, number)
);
CREATE INDEX IF NOT EXISTS tenant_purchase_records_tenant_kind_idx ON tenant_purchase_records(tenant_id, kind, created_at DESC);
