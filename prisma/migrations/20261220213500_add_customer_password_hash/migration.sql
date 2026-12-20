-- Add optional Argon2id password / 4-digit PIN hash for free password-based storefront login
ALTER TABLE "CustomerAccount" ADD COLUMN IF NOT EXISTS "passwordHash" VARCHAR(255);
