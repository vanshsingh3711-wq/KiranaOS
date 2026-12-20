-- 1. Cascade membership, entitlement, subscription, and tenant settings on Business/User/Store delete
ALTER TABLE "FeatureEntitlement" DROP CONSTRAINT "FeatureEntitlement_tenantId_fkey";
ALTER TABLE "StoreMembership" DROP CONSTRAINT "StoreMembership_membershipId_fkey";
ALTER TABLE "StoreMembership" DROP CONSTRAINT "StoreMembership_storeId_fkey";
ALTER TABLE "StoreMembership" DROP CONSTRAINT "StoreMembership_tenantId_fkey";
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_tenantId_fkey";
ALTER TABLE "TenantSettings" DROP CONSTRAINT "TenantSettings_tenantId_fkey";
ALTER TABLE "UserMembership" DROP CONSTRAINT "UserMembership_tenantId_fkey";
ALTER TABLE "UserMembership" DROP CONSTRAINT "UserMembership_userId_fkey";

ALTER TABLE "TenantSettings" ADD CONSTRAINT "TenantSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeatureEntitlement" ADD CONSTRAINT "FeatureEntitlement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserMembership" ADD CONSTRAINT "UserMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserMembership" ADD CONSTRAINT "UserMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "UserMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Automatically ensure UserMembership + StoreMembership exist whenever a User is inserted
CREATE OR REPLACE FUNCTION kirana_ensure_user_membership()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_membership_id uuid;
BEGIN
  INSERT INTO "UserMembership" ("id", "tenantId", "userId", "role", "isActive", "isDefault", "createdAt", "updatedAt")
  VALUES (gen_random_uuid(), NEW."tenantId", NEW."id", NEW."role", NEW."isActive", true, now(), now())
  ON CONFLICT ("tenantId", "userId") DO UPDATE
    SET "role" = EXCLUDED."role",
        "isActive" = EXCLUDED."isActive",
        "updatedAt" = now()
  RETURNING "id" INTO v_membership_id;

  INSERT INTO "StoreMembership" ("id", "tenantId", "membershipId", "storeId", "isActive", "createdAt")
  VALUES (gen_random_uuid(), NEW."tenantId", v_membership_id, NEW."storeId", NEW."isActive", now())
  ON CONFLICT ("membershipId", "storeId") DO UPDATE
    SET "isActive" = EXCLUDED."isActive";

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ensure_user_membership ON "User";
CREATE TRIGGER trg_ensure_user_membership
  AFTER INSERT ON "User"
  FOR EACH ROW EXECUTE FUNCTION kirana_ensure_user_membership();

-- 3. Idempotent backfill for any existing User without membership rows
INSERT INTO "UserMembership" ("id", "tenantId", "userId", "role", "isActive", "isDefault", "createdAt", "updatedAt")
SELECT gen_random_uuid(), u."tenantId", u."id", u."role", u."isActive", true, now(), now()
FROM "User" u
ON CONFLICT ("tenantId", "userId") DO NOTHING;

INSERT INTO "StoreMembership" ("id", "tenantId", "membershipId", "storeId", "isActive", "createdAt")
SELECT gen_random_uuid(), u."tenantId", um."id", u."storeId", u."isActive", now()
FROM "User" u
JOIN "UserMembership" um ON um."tenantId" = u."tenantId" AND um."userId" = u."id"
ON CONFLICT ("membershipId", "storeId") DO NOTHING;
