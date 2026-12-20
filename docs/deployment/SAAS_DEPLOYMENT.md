# KiranaOS Multi-Tenant SaaS & Online Store Production Deployment Guide

This guide covers deploying, operating, securing, and backing up **KiranaOS SaaS + Customer Online Store** in production. It builds on [LOCAL_DEPLOYMENT.md](file:///home/vansh/Documents/business/kirana_os/docs/deployment/LOCAL_DEPLOYMENT.md) for single-instance/VPS setups.

---

## 1. Architecture Overview

KiranaOS runs as a multi-tenant modular monolith on **Next.js 16 + React 19 + Prisma 6 + PostgreSQL 15+**:

- **Merchant Workspace (`/*`, `/api/v1/*`)**: Multi-tenant business & branch workspace scoped strictly by verified session `(tenantId, storeId)` and RBAC + SaaS entitlements (`CORE` vs `CORE_ONLINE`).
- **Tenant Onboarding (`/onboarding`, `POST /api/v1/onboarding/tenant`)**: Self-serve registration provisioning `Business`, `Store`, `TenantSettings`, `Subscription`, `FeatureEntitlement`, COA/units/expense categories, and Owner memberships atomically.
- **Reusable Customer Storefront PWA (`/store/[slug]/*`, `/api/public/store/[slug]/*`)**: Mobile-first storefront sharing live inventory, loose-weight unit conversion, and `finalizeSaleInTx` / `voidCompletedSaleInTx` accounting engines.
- **PostgreSQL Row-Level Security (RLS)**: Non-superuser `kirana_app` role (`NOBYPASSRLS`) enforced via `withTenantTx` (`app.current_tenant_id`) and `withPublicStoreTx` (`app.public_store_id`) across tenant-scoped tables.

---

## 2. Required Environment Variables

Configure `.env` from [`.env.example`](file:///home/vansh/Documents/business/kirana_os/.env.example):

```bash
NODE_ENV="production"
NEXT_PUBLIC_APP_NAME="KiranaOS"
NEXT_PUBLIC_APP_URL="https://app.kiranaos.in"
NEXT_PUBLIC_DEFAULT_LOCALE="en"

# PostgreSQL 15+ with pg_trgm extension
DATABASE_URL="postgresql://postgres:STRONG_PASSWORD@127.0.0.1:5432/kiranaos?schema=public"
DATABASE_URL_TEST="postgresql://postgres:STRONG_PASSWORD@127.0.0.1:5432/kiranaos_test?schema=public"

# Session & Customer OTP Cryptography (generate with: openssl rand -hex 32)
SESSION_SECRET="<64-char-hex-secret>"
SESSION_TTL_HOURS=24
OTP_PEPPER="<64-char-hex-secret>"
ENABLE_DEV_OTP_PREVIEW="false"

# Production Storefront OTP Webhook Provider (EnvWebhookOtpProvider)
OTP_PROVIDER_URL="https://your-sms-or-otp-relay.example.com/otp/send"
OTP_PROVIDER_TOKEN="<bearer-token>"

# Tenant-Namespaced Asset Storage Root (tenants/{tenantId}/stores/{storeId}/...)
STORAGE_LOCAL_DIR="/var/lib/kiranaos/storage"
```

Optional WhatsApp Cloud API / BSP Relay (`WHATSAPP_API_PROVIDER="meta" | "webhook"`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`) may also be set; when blank, stores continue using logged `wa.me` links without fake delivery states.

---

## 3. Initial Deploy & Zero-Downtime Existing Shop Migration

1. **Take a verified snapshot before any production rollout:**
   ```bash
   ./scripts/backup-db.sh backups/pre-saas-deploy.kirana-snapshot.json.gz "$DATABASE_URL"
   ./scripts/verify-backup.sh "$DATABASE_URL_TEST" backups/pre-saas-deploy.kirana-snapshot.json.gz
   ```
2. **Build & deploy Prisma migrations (`20` migrations):**
   ```bash
   pnpm install --frozen-lockfile
   pnpm db:generate
   npx prisma migrate deploy
   pnpm build
   ```
3. **If upgrading a pre-SaaS single-shop database**, run the idempotent tenant backfill & verify:
   ```bash
   node scripts/backfill-saas-tenants.mjs
   ```
4. **Start the production server behind HTTPS (Caddy / Nginx):**
   ```bash
   npx next start -H 0.0.0.0 -p 3000
   curl -fsS http://127.0.0.1:3000/api/health
   ```
   Reverse proxy requirements: forward `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto` accurately so `src/proxy.ts` and `assertSameOrigin()` validate HTTPS same-origin requests correctly.

---

## 4. Storage Operations (`STORAGE_LOCAL_DIR`)

- Uploaded branding logos, banners, and product photos live under:
  `${STORAGE_LOCAL_DIR}/tenants/{tenantId}/stores/{storeId}/{branding|products}/<uuid>.<ext>`
- `LocalDiskStorageAdapter` validates magic bytes (`image/png`, `image/jpeg`, `image/webp`, `<= 2 MB`), strips path traversal tokens, and `GET /api/public/assets/[...key]` serves only `branding`/`products` assets for `isActive = true` stores in `ACTIVE` businesses with `X-Content-Type-Options: nosniff`.
- Include `${STORAGE_LOCAL_DIR}` in daily volume/disk snapshots alongside PostgreSQL backups.

---

## 5. Multi-Tenant Backup, Restore & Integrity Reconciliation

Both PostgreSQL custom dumps (`pg_dump`) and portable SHA-256 gzip snapshots (`scripts/portable-db-snapshot.mjs`) back up all **63** tables (core accounting + SaaS memberships, entitlements, carts, orders, and inventory reservations):

```bash
# Daily snapshot (recommended 22:30 IST cron)
./scripts/backup-db.sh

# Isolated restore + GL Trial Balance verification into DATABASE_URL_TEST
./scripts/verify-backup.sh
```

After restoring a production snapshot, confirm all 7 accounting & sub-ledger invariants pass per store via `GET /api/v1/finance/reconciliation` (`ok: true`, `passedCount: 7`, `totalChecks: 7`).

---

## 6. Security & Performance Verification Checklist

- **HTTP Security Headers (`src/lib/security-headers.ts` + `next.config.ts`)**: `poweredByHeader: false`, `Content-Security-Policy` (`frame-ancestors 'none'`, `form-action 'self'`, `base-uri 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy`.
- **Same-Origin CSRF Defense (`src/proxy.ts`)**: Verifies `Origin` vs `Host`/`X-Forwarded-Host` on all state-changing `/api/v1/*` and `/api/public/*` routes.
- **OTP Protection**: 6-digit HMAC-SHA256 hashed OTPs (`OtpChallenge`), 5-minute TTL, per-phone+IP request rate limit (5 / 15m), 5-attempt lockout, zero preview leakage when `NODE_ENV="production"`.
- **Tenant & Storefront Performance**:
  - POS 10k-SKU `pg_trgm` `ILIKE` search (`31.29 ms`, `EXPLAIN ANALYZE` execution `22.09 ms`), exact barcode lookup (`18.03 ms`).
  - Public storefront 10k-SKU catalog query (`21.56 ms`, execution `0.11 ms`), `OnlineOrder` queue (`0.26 ms`), `InventoryReservation` expiry scan (`1.07 ms`).
  Re-run benchmark anytime against `DATABASE_URL_TEST` via:
  ```bash
  node scripts/benchmark-10k-sku.mjs
  ```
