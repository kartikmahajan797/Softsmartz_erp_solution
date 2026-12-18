-- Warehouses become per-tenant inventory records.
ALTER TABLE tenant_inventory_records DROP CONSTRAINT IF EXISTS tenant_inventory_records_kind_check;
ALTER TABLE tenant_inventory_records ADD CONSTRAINT tenant_inventory_records_kind_check
  CHECK (kind IN ('item', 'movement', 'adjustment', 'transfer', 'count', 'warehouse'));
