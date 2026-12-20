-- Tenant-scoped employee, attendance, roster, leave and payroll-input records.
CREATE TABLE IF NOT EXISTS tenant_hr_records (
  tenant_id text NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('employee', 'attendance', 'leave', 'roster', 'payroll', 'payroll_lock')),
  id text NOT NULL,
  number text NOT NULL,
  payload jsonb NOT NULL,
  created_by text REFERENCES tenant_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, id)
);
CREATE INDEX IF NOT EXISTS tenant_hr_records_tenant_kind_idx
  ON tenant_hr_records(tenant_id, kind, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_hr_employee_code_idx
  ON tenant_hr_records(tenant_id, (payload->>'code')) WHERE kind = 'employee';
