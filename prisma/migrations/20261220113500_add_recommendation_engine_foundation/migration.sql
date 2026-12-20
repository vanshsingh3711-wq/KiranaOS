-- CreateEnum
CREATE TYPE "RecommendationType" AS ENUM ('SIMILAR_PRODUCTS', 'FREQUENTLY_BOUGHT_TOGETHER', 'COMPLETE_YOUR_BASKET', 'BUY_AGAIN', 'POPULAR_IN_STORE', 'PERSONALIZED');

-- CreateEnum
CREATE TYPE "ProductRelationType" AS ENUM ('SIMILAR', 'COMPLEMENTARY', 'PROMOTIONAL');

-- CreateEnum
CREATE TYPE "RecommendationRuleAction" AS ENUM ('PIN', 'EXCLUDE', 'PROMOTE');

-- CreateEnum
CREATE TYPE "ProductEventType" AS ENUM ('PRODUCT_VIEWED', 'PRODUCT_SEARCHED', 'RECOMMENDATION_CLICKED', 'ADDED_TO_CART', 'REMOVED_FROM_CART', 'PRODUCT_PURCHASED');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'RECOMMENDATION_CONFIG_CHANGED';

-- CreateTable
CREATE TABLE "RecommendationConfig" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "enabledTypes" TEXT[] DEFAULT ARRAY['SIMILAR_PRODUCTS', 'FREQUENTLY_BOUGHT_TOGETHER', 'COMPLETE_YOUR_BASKET', 'BUY_AGAIN', 'POPULAR_IN_STORE', 'PERSONALIZED']::TEXT[],
    "maxItemsPerSection" INTEGER NOT NULL DEFAULT 8,
    "lookbackDays" INTEGER NOT NULL DEFAULT 90,
    "minPairCount" INTEGER NOT NULL DEFAULT 2,
    "minSupport" DECIMAL(8,6) NOT NULL DEFAULT 0.020000,
    "minConfidence" DECIMAL(8,6) NOT NULL DEFAULT 0.150000,
    "minLift" DECIMAL(10,4) NOT NULL DEFAULT 1.1000,
    "contentWeightsJson" JSONB,
    "hybridWeightsJson" JSONB,
    "lastComputedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "RecommendationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MerchantRecommendationRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "recommendationType" "RecommendationType",
    "action" "RecommendationRuleAction" NOT NULL,
    "sourceProductId" UUID,
    "targetProductId" UUID NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMPTZ(6),
    "endsAt" TIMESTAMPTZ(6),
    "note" VARCHAR(200),
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "MerchantRecommendationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRelation" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "sourceProductId" UUID NOT NULL,
    "targetProductId" UUID NOT NULL,
    "relationType" "ProductRelationType" NOT NULL,
    "weight" DECIMAL(6,4) NOT NULL DEFAULT 1.0000,
    "isMerchantCurated" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ProductRelation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPopularity" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "windowDays" INTEGER NOT NULL DEFAULT 30,
    "completedOrderCount" INTEGER NOT NULL DEFAULT 0,
    "uniqueCustomerCount" INTEGER NOT NULL DEFAULT 0,
    "totalUnitsSold" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "recent7dOrders" INTEGER NOT NULL DEFAULT 0,
    "prior21dWeeklyAvg" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "weightedRevenue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bestSellerScore" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "trendingScore" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "categoryRank" INTEGER NOT NULL DEFAULT 0,
    "storeRank" INTEGER NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductPopularity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCoPurchase" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "sourceProductId" UUID NOT NULL,
    "targetProductId" UUID NOT NULL,
    "windowDays" INTEGER NOT NULL DEFAULT 90,
    "pairCount" INTEGER NOT NULL,
    "sourceOrderCount" INTEGER NOT NULL,
    "targetOrderCount" INTEGER NOT NULL,
    "totalBaskets" INTEGER NOT NULL,
    "support" DECIMAL(8,6) NOT NULL,
    "confidence" DECIMAL(8,6) NOT NULL,
    "lift" DECIMAL(10,4) NOT NULL,
    "compositeScore" DECIMAL(8,4) NOT NULL,
    "computedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCoPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRecommendation" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "sourceProductId" UUID NOT NULL,
    "targetProductId" UUID NOT NULL,
    "recommendationType" "RecommendationType" NOT NULL,
    "score" DECIMAL(8,4) NOT NULL,
    "algorithm" VARCHAR(48) NOT NULL,
    "reasonCode" VARCHAR(48) NOT NULL,
    "position" INTEGER NOT NULL,
    "computedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ProductRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductEvent" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "eventType" "ProductEventType" NOT NULL,
    "clientEventId" VARCHAR(64),
    "anonVisitorId" VARCHAR(64),
    "customerAccountId" UUID,
    "productId" UUID,
    "searchQuery" VARCHAR(120),
    "recommendationType" "RecommendationType",
    "algorithm" VARCHAR(48),
    "sourceProductId" UUID,
    "impressionId" UUID,
    "position" INTEGER,
    "orderId" UUID,
    "saleId" UUID,
    "quantity" DECIMAL(14,3),
    "unitPrice" DECIMAL(14,2),
    "metadataJson" JSONB,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationImpression" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "impressionGroupId" UUID NOT NULL,
    "recommendationType" "RecommendationType" NOT NULL,
    "algorithm" VARCHAR(48) NOT NULL,
    "reasonCode" VARCHAR(48) NOT NULL,
    "productId" UUID NOT NULL,
    "sourceProductId" UUID,
    "position" INTEGER NOT NULL,
    "anonVisitorId" VARCHAR(64),
    "customerAccountId" UUID,
    "fallbackUsed" BOOLEAN NOT NULL DEFAULT false,
    "shownAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationImpression_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerProductInteraction" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "actorKey" VARCHAR(96) NOT NULL,
    "customerAccountId" UUID,
    "productId" UUID NOT NULL,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "cartAddCount" INTEGER NOT NULL DEFAULT 0,
    "cartRemoveCount" INTEGER NOT NULL DEFAULT 0,
    "recClickCount" INTEGER NOT NULL DEFAULT 0,
    "purchaseCount" INTEGER NOT NULL DEFAULT 0,
    "affinityScore" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "lastInteractedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastPurchasedAt" TIMESTAMPTZ(6),

    CONSTRAINT "CustomerProductInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerRecommendationProfile" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "customerAccountId" UUID NOT NULL,
    "categoryAffinitiesJson" JSONB NOT NULL,
    "brandAffinitiesJson" JSONB NOT NULL,
    "buyAgainJson" JSONB NOT NULL,
    "lastOrderAt" TIMESTAMPTZ(6),
    "orderCount" INTEGER NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CustomerRecommendationProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationConfig_storeId_key" ON "RecommendationConfig"("storeId");

-- CreateIndex
CREATE INDEX "RecommendationConfig_tenantId_storeId_idx" ON "RecommendationConfig"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "MerchantRecommendationRule_tenantId_storeId_isActive_idx" ON "MerchantRecommendationRule"("tenantId", "storeId", "isActive");

-- CreateIndex
CREATE INDEX "MerchantRecommendationRule_storeId_recommendationType_actio_idx" ON "MerchantRecommendationRule"("storeId", "recommendationType", "action", "isActive");

-- CreateIndex
CREATE INDEX "ProductRelation_tenantId_storeId_sourceProductId_relationTy_idx" ON "ProductRelation"("tenantId", "storeId", "sourceProductId", "relationType");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRelation_storeId_sourceProductId_targetProductId_rel_key" ON "ProductRelation"("storeId", "sourceProductId", "targetProductId", "relationType");

-- CreateIndex
CREATE INDEX "ProductPopularity_tenantId_storeId_windowDays_bestSellerSco_idx" ON "ProductPopularity"("tenantId", "storeId", "windowDays", "bestSellerScore" DESC);

-- CreateIndex
CREATE INDEX "ProductPopularity_storeId_windowDays_trendingScore_idx" ON "ProductPopularity"("storeId", "windowDays", "trendingScore" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ProductPopularity_storeId_productId_windowDays_key" ON "ProductPopularity"("storeId", "productId", "windowDays");

-- CreateIndex
CREATE INDEX "ProductCoPurchase_tenantId_storeId_sourceProductId_composit_idx" ON "ProductCoPurchase"("tenantId", "storeId", "sourceProductId", "compositeScore" DESC);

-- CreateIndex
CREATE INDEX "ProductCoPurchase_storeId_windowDays_pairCount_idx" ON "ProductCoPurchase"("storeId", "windowDays", "pairCount" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ProductCoPurchase_storeId_sourceProductId_targetProductId_w_key" ON "ProductCoPurchase"("storeId", "sourceProductId", "targetProductId", "windowDays");

-- CreateIndex
CREATE INDEX "ProductRecommendation_tenantId_storeId_sourceProductId_reco_idx" ON "ProductRecommendation"("tenantId", "storeId", "sourceProductId", "recommendationType", "position" ASC);

-- CreateIndex
CREATE INDEX "ProductRecommendation_expiresAt_idx" ON "ProductRecommendation"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRecommendation_storeId_sourceProductId_recommendatio_key" ON "ProductRecommendation"("storeId", "sourceProductId", "recommendationType", "targetProductId");

-- CreateIndex
CREATE INDEX "ProductEvent_tenantId_storeId_occurredAt_idx" ON "ProductEvent"("tenantId", "storeId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "ProductEvent_storeId_eventType_occurredAt_idx" ON "ProductEvent"("storeId", "eventType", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "ProductEvent_storeId_customerAccountId_occurredAt_idx" ON "ProductEvent"("storeId", "customerAccountId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "ProductEvent_storeId_anonVisitorId_occurredAt_idx" ON "ProductEvent"("storeId", "anonVisitorId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "RecommendationImpression_tenantId_storeId_shownAt_idx" ON "RecommendationImpression"("tenantId", "storeId", "shownAt" DESC);

-- CreateIndex
CREATE INDEX "RecommendationImpression_storeId_recommendationType_shownAt_idx" ON "RecommendationImpression"("storeId", "recommendationType", "shownAt" DESC);

-- CreateIndex
CREATE INDEX "RecommendationImpression_storeId_impressionGroupId_idx" ON "RecommendationImpression"("storeId", "impressionGroupId");

-- CreateIndex
CREATE INDEX "CustomerProductInteraction_tenantId_storeId_actorKey_affini_idx" ON "CustomerProductInteraction"("tenantId", "storeId", "actorKey", "affinityScore" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerProductInteraction_storeId_actorKey_productId_key" ON "CustomerProductInteraction"("storeId", "actorKey", "productId");

-- CreateIndex
CREATE INDEX "CustomerRecommendationProfile_tenantId_storeId_computedAt_idx" ON "CustomerRecommendationProfile"("tenantId", "storeId", "computedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerRecommendationProfile_storeId_customerAccountId_key" ON "CustomerRecommendationProfile"("storeId", "customerAccountId");

-- AddForeignKey
ALTER TABLE "RecommendationConfig" ADD CONSTRAINT "RecommendationConfig_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationConfig" ADD CONSTRAINT "RecommendationConfig_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantRecommendationRule" ADD CONSTRAINT "MerchantRecommendationRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantRecommendationRule" ADD CONSTRAINT "MerchantRecommendationRule_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantRecommendationRule" ADD CONSTRAINT "MerchantRecommendationRule_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantRecommendationRule" ADD CONSTRAINT "MerchantRecommendationRule_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MerchantRecommendationRule" ADD CONSTRAINT "MerchantRecommendationRule_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelation" ADD CONSTRAINT "ProductRelation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPopularity" ADD CONSTRAINT "ProductPopularity_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPopularity" ADD CONSTRAINT "ProductPopularity_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPopularity" ADD CONSTRAINT "ProductPopularity_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCoPurchase" ADD CONSTRAINT "ProductCoPurchase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCoPurchase" ADD CONSTRAINT "ProductCoPurchase_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCoPurchase" ADD CONSTRAINT "ProductCoPurchase_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCoPurchase" ADD CONSTRAINT "ProductCoPurchase_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecommendation" ADD CONSTRAINT "ProductRecommendation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecommendation" ADD CONSTRAINT "ProductRecommendation_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecommendation" ADD CONSTRAINT "ProductRecommendation_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecommendation" ADD CONSTRAINT "ProductRecommendation_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductEvent" ADD CONSTRAINT "ProductEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductEvent" ADD CONSTRAINT "ProductEvent_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductEvent" ADD CONSTRAINT "ProductEvent_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductEvent" ADD CONSTRAINT "ProductEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductEvent" ADD CONSTRAINT "ProductEvent_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationImpression" ADD CONSTRAINT "RecommendationImpression_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationImpression" ADD CONSTRAINT "RecommendationImpression_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationImpression" ADD CONSTRAINT "RecommendationImpression_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationImpression" ADD CONSTRAINT "RecommendationImpression_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationImpression" ADD CONSTRAINT "RecommendationImpression_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProductInteraction" ADD CONSTRAINT "CustomerProductInteraction_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProductInteraction" ADD CONSTRAINT "CustomerProductInteraction_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProductInteraction" ADD CONSTRAINT "CustomerProductInteraction_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProductInteraction" ADD CONSTRAINT "CustomerProductInteraction_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRecommendationProfile" ADD CONSTRAINT "CustomerRecommendationProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRecommendationProfile" ADD CONSTRAINT "CustomerRecommendationProfile_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRecommendationProfile" ADD CONSTRAINT "CustomerRecommendationProfile_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Recommendation Engine Integrity Constraints & Deduplication Indexes
CREATE UNIQUE INDEX "ProductEvent_storeId_clientEventId_key"
  ON "ProductEvent"("storeId", "clientEventId")
  WHERE "clientEventId" IS NOT NULL;

ALTER TABLE "ProductRelation"
  ADD CONSTRAINT "ProductRelation_no_self_ref_chk"
  CHECK ("sourceProductId" <> "targetProductId");

ALTER TABLE "ProductCoPurchase"
  ADD CONSTRAINT "ProductCoPurchase_no_self_ref_chk"
  CHECK ("sourceProductId" <> "targetProductId");

-- Tenant Consistency Triggers (reusing kirana_sync_tenant_from_store)
DO $$
DECLARE
  tbl text;
  rec_tables text[] := ARRAY[
    'RecommendationConfig',
    'MerchantRecommendationRule',
    'ProductRelation',
    'ProductPopularity',
    'ProductCoPurchase',
    'ProductRecommendation',
    'ProductEvent',
    'RecommendationImpression',
    'CustomerProductInteraction',
    'CustomerRecommendationProfile'
  ];
BEGIN
  FOREACH tbl IN ARRAY rec_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_sync_tenant ON %I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_sync_tenant BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION kirana_sync_tenant_from_store()',
      tbl
    );
  END LOOP;
END $$;

-- Explicit runtime role grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "RecommendationConfig",
  "MerchantRecommendationRule",
  "ProductRelation",
  "ProductPopularity",
  "ProductCoPurchase",
  "ProductRecommendation",
  "ProductEvent",
  "RecommendationImpression",
  "CustomerProductInteraction",
  "CustomerRecommendationProfile"
TO kirana_app;

-- Public catalog-readable tables (tenant full access; public storefront SELECT-only for active enabled store)
DO $$
DECLARE
  tbl text;
  public_read_tables text[] := ARRAY[
    'RecommendationConfig',
    'MerchantRecommendationRule',
    'ProductRelation',
    'ProductPopularity',
    'ProductCoPurchase',
    'ProductRecommendation'
  ];
BEGIN
  FOREACH tbl IN ARRAY public_read_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS kirana_tenant_isolation ON %I', tbl);
    EXECUTE format('DROP POLICY IF EXISTS kirana_public_store_select ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY kirana_tenant_isolation ON %I
        FOR ALL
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
    EXECUTE format(
      'CREATE POLICY kirana_public_store_select ON %I
        FOR SELECT
        USING (
          NULLIF(current_setting(''app.public_store_id'', true), '''') IS NOT NULL
          AND "storeId"::text = current_setting(''app.public_store_id'', true)
          AND EXISTS (
            SELECT 1 FROM "Store" s
            WHERE s."id" = %I."storeId"
              AND s."isActive" = true
              AND s."storefrontEnabled" = true
          )
        )',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Private shopper telemetry & profile tables (strictly tenant-context only)
DO $$
DECLARE
  tbl text;
  private_tables text[] := ARRAY[
    'ProductEvent',
    'RecommendationImpression',
    'CustomerProductInteraction',
    'CustomerRecommendationProfile'
  ];
BEGIN
  FOREACH tbl IN ARRAY private_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS kirana_tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY kirana_tenant_isolation ON %I
        FOR ALL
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
