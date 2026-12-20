-- 1. Idempotent pre-backfill safety net before tightening NOT NULL constraints
UPDATE "Business"
SET "slug" = COALESCE(
  NULLIF(btrim(regexp_replace(lower("name"), '[^a-z0-9]+', '-', 'g'), '-'), ''),
  'shop'
) || '-' || left("id"::text, 8)
WHERE "slug" IS NULL OR btrim("slug") = '';

UPDATE "Store"
SET "slug" = COALESCE(
  NULLIF(btrim(regexp_replace(lower("name"), '[^a-z0-9]+', '-', 'g'), '-'), ''),
  'store'
) || '-' || left("id"::text, 8)
WHERE "slug" IS NULL OR btrim("slug") = '';

DO $$
DECLARE
  tbl text;
  store_tables text[] := ARRAY[
    'IdempotencyRecord','User','Session','LoginHistory','Account','ExpenseCategory',
    'UnitOfMeasure','Category','Product','ProductUnit','InventoryBalance','InventoryBatch',
    'StockMovement','StockCountSession','JournalEntry','SequenceCounter','AuditLog',
    'Supplier','SupplierLedgerEntry','PurchaseOrder','Purchase','PurchaseReturn',
    'SupplierPayment','CashRegisterSession','CashbookEntry','Customer','CustomerLedgerEntry',
    'CustomerPayment','Sale','SalesReturn','Expense','OwnerTransaction','WhatsAppOutbox',
    'VoiceCommandLog'
  ];
BEGIN
  FOREACH tbl IN ARRAY store_tables LOOP
    EXECUTE format(
      'UPDATE %I AS t SET "tenantId" = s."businessId" FROM "Store" AS s WHERE t."storeId" = s."id" AND t."tenantId" IS DISTINCT FROM s."businessId"',
      tbl
    );
  END LOOP;
END $$;

UPDATE "StockCountItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "StockCountSession" p WHERE c."sessionId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "JournalLine" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "JournalEntry" p WHERE c."journalEntryId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "PurchaseOrderItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "PurchaseOrder" p WHERE c."purchaseOrderId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "PurchaseItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "Purchase" p WHERE c."purchaseId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "PurchaseReturnItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "PurchaseReturn" p WHERE c."purchaseReturnId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "SaleItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "Sale" p WHERE c."saleId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "SalePayment" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "Sale" p WHERE c."saleId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "SalesReturnItem" c SET "tenantId" = p."tenantId", "storeId" = p."storeId" FROM "SalesReturn" p WHERE c."salesReturnId" = p."id" AND (c."tenantId" IS NULL OR c."storeId" IS NULL);
UPDATE "StoreTransferItem" c SET "tenantId" = p."businessId" FROM "StoreTransfer" p WHERE c."transferId" = p."id" AND c."tenantId" IS NULL;

-- 2. Enforce NOT NULL constraints
ALTER TABLE "Account" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "AuditLog" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Business" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "CashRegisterSession" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CashbookEntry" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Category" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Customer" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CustomerLedgerEntry" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CustomerPayment" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Expense" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "ExpenseCategory" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "IdempotencyRecord" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "InventoryBalance" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "InventoryBatch" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "JournalEntry" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "JournalLine" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "OwnerTransaction" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Product" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "ProductUnit" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Purchase" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "PurchaseItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "PurchaseOrder" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "PurchaseOrderItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "PurchaseReturn" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "PurchaseReturnItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Sale" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SaleItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SalePayment" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SalesReturn" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SalesReturnItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SequenceCounter" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Session" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "StockCountItem" ALTER COLUMN "storeId" SET NOT NULL,
ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "StockCountSession" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "StockMovement" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Store" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "StoreTransferItem" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "Supplier" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SupplierLedgerEntry" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "SupplierPayment" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "UnitOfMeasure" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "User" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "VoiceCommandLog" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "WhatsAppOutbox" ALTER COLUMN "tenantId" SET NOT NULL;

-- 3. Automatic slug & tenantId consistency triggers (DB-level guard against cross-tenant inserts)
CREATE OR REPLACE FUNCTION kirana_assign_slug_if_null()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_base text;
  v_id_part text;
BEGIN
  IF NEW."slug" IS NULL OR btrim(NEW."slug") = '' THEN
    v_base := btrim(regexp_replace(lower(COALESCE(NEW."name", 'shop')), '[^a-z0-9]+', '-', 'g'), '-');
    IF length(v_base) < 2 THEN
      v_base := 'shop';
    END IF;
    v_id_part := left(COALESCE(NEW."id"::text, substr(md5(random()::text), 1, 8)), 8);
    NEW."slug" := left(v_base, 64) || '-' || v_id_part;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_business_slug ON "Business";
CREATE TRIGGER trg_business_slug
  BEFORE INSERT ON "Business"
  FOR EACH ROW EXECUTE FUNCTION kirana_assign_slug_if_null();

DROP TRIGGER IF EXISTS trg_store_slug ON "Store";
CREATE TRIGGER trg_store_slug
  BEFORE INSERT ON "Store"
  FOR EACH ROW EXECUTE FUNCTION kirana_assign_slug_if_null();

CREATE OR REPLACE FUNCTION kirana_sync_tenant_from_store()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_expected_tenant uuid;
BEGIN
  IF NEW."storeId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "businessId" INTO v_expected_tenant FROM "Store" WHERE "id" = NEW."storeId";
  IF v_expected_tenant IS NULL THEN
    RAISE EXCEPTION 'INVALID_STORE_FOR_TENANT: store % does not exist', NEW."storeId";
  END IF;

  IF NEW."tenantId" IS NULL THEN
    NEW."tenantId" := v_expected_tenant;
  ELSIF NEW."tenantId" <> v_expected_tenant THEN
    RAISE EXCEPTION 'TENANT_STORE_MISMATCH: tenantId % does not match store % businessId %',
      NEW."tenantId", NEW."storeId", v_expected_tenant;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION kirana_sync_tenant_from_parent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_fk_col text := TG_ARGV[0];
  v_parent_tbl text := TG_ARGV[1];
  v_fk_id uuid;
  v_parent_tenant uuid;
  v_parent_store uuid;
BEGIN
  v_fk_id := (to_jsonb(NEW) ->> v_fk_col)::uuid;
  EXECUTE format('SELECT "tenantId", "storeId" FROM %I WHERE "id" = $1', v_parent_tbl)
    INTO v_parent_tenant, v_parent_store
    USING v_fk_id;

  IF v_parent_tenant IS NULL OR v_parent_store IS NULL THEN
    RAISE EXCEPTION 'INVALID_PARENT_FOR_TENANT: parent %.% (%) missing', v_parent_tbl, v_fk_col, v_fk_id;
  END IF;

  IF NEW."tenantId" IS NULL THEN
    NEW."tenantId" := v_parent_tenant;
  ELSIF NEW."tenantId" <> v_parent_tenant THEN
    RAISE EXCEPTION 'TENANT_PARENT_MISMATCH: child tenantId % <> parent tenantId %', NEW."tenantId", v_parent_tenant;
  END IF;

  IF NEW."storeId" IS NULL THEN
    NEW."storeId" := v_parent_store;
  ELSIF NEW."storeId" <> v_parent_store THEN
    RAISE EXCEPTION 'STORE_PARENT_MISMATCH: child storeId % <> parent storeId %', NEW."storeId", v_parent_store;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION kirana_sync_transfer_item_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_biz uuid;
BEGIN
  SELECT "businessId" INTO v_biz FROM "StoreTransfer" WHERE "id" = NEW."transferId";
  IF v_biz IS NULL THEN
    RAISE EXCEPTION 'INVALID_TRANSFER_FOR_TENANT: transfer % missing', NEW."transferId";
  END IF;
  IF NEW."tenantId" IS NULL THEN
    NEW."tenantId" := v_biz;
  ELSIF NEW."tenantId" <> v_biz THEN
    RAISE EXCEPTION 'TENANT_TRANSFER_MISMATCH: % <> %', NEW."tenantId", v_biz;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl text;
  store_tables text[] := ARRAY[
    'IdempotencyRecord','User','Session','LoginHistory','Account','ExpenseCategory',
    'UnitOfMeasure','Category','Product','ProductUnit','InventoryBalance','InventoryBatch',
    'StockMovement','StockCountSession','JournalEntry','SequenceCounter','AuditLog',
    'Supplier','SupplierLedgerEntry','PurchaseOrder','Purchase','PurchaseReturn',
    'SupplierPayment','CashRegisterSession','CashbookEntry','Customer','CustomerLedgerEntry',
    'CustomerPayment','Sale','SalesReturn','Expense','OwnerTransaction','WhatsAppOutbox',
    'VoiceCommandLog','InventoryReservation','CustomerStoreLink','OnlineCart','OnlineCartItem',
    'OnlineOrder','OnlineOrderItem','OnlineOrderEvent','OnlineOrderPayment','StoreMembership'
  ];
BEGIN
  FOREACH tbl IN ARRAY store_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_sync_tenant ON %I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_sync_tenant BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_store()',
      tbl
    );
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "StockCountItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "StockCountItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('sessionId', 'StockCountSession');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "JournalLine";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "JournalLine" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('journalEntryId', 'JournalEntry');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "PurchaseOrderItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "PurchaseOrderItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('purchaseOrderId', 'PurchaseOrder');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "PurchaseItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "PurchaseItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('purchaseId', 'Purchase');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "PurchaseReturnItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "PurchaseReturnItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('purchaseReturnId', 'PurchaseReturn');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "SaleItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "SaleItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('saleId', 'Sale');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "SalePayment";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "SalePayment" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('saleId', 'Sale');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "SalesReturnItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "SalesReturnItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_parent('salesReturnId', 'SalesReturn');

DROP TRIGGER IF EXISTS trg_sync_tenant_parent ON "StoreTransferItem";
CREATE TRIGGER trg_sync_tenant_parent BEFORE INSERT OR UPDATE ON "StoreTransferItem" FOR EACH ROW EXECUTE FUNCTION kirana_sync_transfer_item_tenant();

-- 4. Non-superuser runtime role & fail-closed PostgreSQL Row-Level Security (RLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kirana_app') THEN
    CREATE ROLE kirana_app NOLOGIN NOBYPASSRLS;
  ELSE
    ALTER ROLE kirana_app NOLOGIN NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT kirana_app TO %I', current_user);
END $$;

GRANT USAGE ON SCHEMA public TO kirana_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kirana_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kirana_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kirana_app;

-- Business (Tenant root)
ALTER TABLE "Business" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Business" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kirana_tenant_isolation ON "Business";
CREATE POLICY kirana_tenant_isolation ON "Business"
  USING (
    NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
    AND "id"::text = current_setting('app.current_tenant_id', true)
  )
  WITH CHECK (
    NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
    AND "id"::text = current_setting('app.current_tenant_id', true)
  );

-- Store & StoreTransfer use "businessId"
ALTER TABLE "Store" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Store" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kirana_tenant_isolation ON "Store";
CREATE POLICY kirana_tenant_isolation ON "Store"
  USING (
    (
      NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
      AND "businessId"::text = current_setting('app.current_tenant_id', true)
    )
    OR (
      NULLIF(current_setting('app.public_store_id', true), '') IS NOT NULL
      AND "isActive" = true
      AND "storefrontEnabled" = true
      AND "id"::text = current_setting('app.public_store_id', true)
    )
  )
  WITH CHECK (
    NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
    AND "businessId"::text = current_setting('app.current_tenant_id', true)
  );

ALTER TABLE "StoreTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StoreTransfer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS kirana_tenant_isolation ON "StoreTransfer";
CREATE POLICY kirana_tenant_isolation ON "StoreTransfer"
  USING (
    NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
    AND "businessId"::text = current_setting('app.current_tenant_id', true)
  )
  WITH CHECK (
    NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
    AND "businessId"::text = current_setting('app.current_tenant_id', true)
  );

-- All tables carrying "tenantId"
DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'IdempotencyRecord','User','Session','LoginHistory','Account','ExpenseCategory',
    'UnitOfMeasure','Category','Product','ProductUnit','InventoryBalance','InventoryBatch',
    'StockMovement','StockCountSession','StockCountItem','JournalEntry','JournalLine',
    'SequenceCounter','AuditLog','Supplier','SupplierLedgerEntry','PurchaseOrder',
    'PurchaseOrderItem','Purchase','PurchaseItem','PurchaseReturn','PurchaseReturnItem',
    'SupplierPayment','CashRegisterSession','CashbookEntry','Customer','CustomerLedgerEntry',
    'CustomerPayment','Sale','SaleItem','SalePayment','SalesReturn','SalesReturnItem',
    'Expense','OwnerTransaction','WhatsAppOutbox','StoreTransferItem','VoiceCommandLog',
    'TenantSettings','Subscription','FeatureEntitlement','UserMembership','StoreMembership',
    'CustomerStoreLink','OnlineCart','OnlineCartItem','OnlineOrder','OnlineOrderItem',
    'OnlineOrderEvent','OnlineOrderPayment','InventoryReservation'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS kirana_tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY kirana_tenant_isolation ON %I
       USING (
         NULLIF(current_setting(''app.current_tenant_id'', true), '''') IS NOT NULL
         AND "tenantId"::text = current_setting(''app.current_tenant_id'', true)
       )
       WITH CHECK (
         NULLIF(current_setting(''app.current_tenant_id'', true), '''') IS NOT NULL
         AND "tenantId"::text = current_setting(''app.current_tenant_id'', true)
       )',
      tbl
    );
  END LOOP;
END $$;

-- Read-only public storefront catalog policy when app.public_store_id is explicitly set
DO $$
DECLARE
  tbl text;
  pub_tables text[] := ARRAY['Product','ProductUnit','Category','UnitOfMeasure','InventoryBalance'];
BEGIN
  FOREACH tbl IN ARRAY pub_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS kirana_public_store_read ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY kirana_public_store_read ON %I FOR SELECT
       USING (
         NULLIF(current_setting(''app.public_store_id'', true), '''') IS NOT NULL
         AND "storeId"::text = current_setting(''app.public_store_id'', true)
       )',
      tbl
    );
  END LOOP;
END $$;
