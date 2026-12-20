-- Phase 11 (TASK-027): High-throughput GIN trigram search indexes for 10,000+ SKU POS & party lookups
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "Product_name_trgm_idx"
  ON "Product" USING GIN ("name" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Product_sku_trgm_idx"
  ON "Product" USING GIN ("sku" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Product_brand_trgm_idx"
  ON "Product" USING GIN ("brand" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Product_searchAliases_trgm_idx"
  ON "Product" USING GIN ("searchAliases" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Product_barcode_trgm_idx"
  ON "Product" USING GIN ("barcode" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "ProductUnit_unitBarcode_trgm_idx"
  ON "ProductUnit" USING GIN ("unitBarcode" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Customer_name_trgm_idx"
  ON "Customer" USING GIN ("name" gin_trgm_ops);
