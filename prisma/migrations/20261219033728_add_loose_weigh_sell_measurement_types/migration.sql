-- CreateEnum
CREATE TYPE "MeasurementType" AS ENUM ('COUNT', 'MASS', 'VOLUME', 'OTHER');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "allowMixedDomainConversion" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isLoose" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "measurementType" "MeasurementType" NOT NULL DEFAULT 'COUNT';

-- AlterTable
ALTER TABLE "UnitOfMeasure" ADD COLUMN     "measurementType" "MeasurementType" NOT NULL DEFAULT 'OTHER';

-- Backfill unit measurementType
UPDATE "UnitOfMeasure" SET "measurementType" = 'MASS' WHERE LOWER("code") IN ('kg', 'g', 'gm', 'gms');
UPDATE "UnitOfMeasure" SET "measurementType" = 'VOLUME' WHERE LOWER("code") IN ('l', 'ltr', 'ml');
UPDATE "UnitOfMeasure" SET "measurementType" = 'COUNT' WHERE LOWER("code") IN ('pcs', 'pkt', 'box', 'ctn', 'dz');

-- Backfill existing products whose base or default sale unit is mass or volume
UPDATE "Product" p
SET "measurementType" = u."measurementType",
    "isLoose" = (u."measurementType" IN ('MASS', 'VOLUME'))
FROM "UnitOfMeasure" u
WHERE p."baseUnitId" = u."id"
  AND u."measurementType" IN ('MASS', 'VOLUME');
