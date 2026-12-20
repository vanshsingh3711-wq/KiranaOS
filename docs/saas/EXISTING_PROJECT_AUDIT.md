# KiranaOS Multi-Tenant SaaS & Online Store — Existing Project Audit

**Audit Date:** 2026-12-19  
**Repository:** `/home/vansh/Documents/business/kirana_os`  
**Audit Scope:** Full inspection of application runtime, Prisma schema (`15` migrations), domain services, API routes, frontend screens, security middleware, and test suites prior to Phase 1 SaaS & Online Store changes.

---

## 1. Current Architecture & Discovered Technology Stack

KiranaOS Core is implemented as a **Next.js App Router modular monolith** backed by **PostgreSQL** via **Prisma ORM**:

| Layer | Actual Implementation Discovered in Code |
| :--- | :--- |
| **Frontend Framework** | Next.js `16.5.3` (App Router, Turbopack), React `19.3.1`, TypeScript `5.9.3` (`strict` mode) |
| **Styling & UI** | Tailwind CSS v4 (`@tailwindcss/postcss`), shadcn/ui (`@radix-ui/react-dialog`, `@radix-ui/react-toast`, `class-variance-authority`), Lucide icons (`lucide-react`), Recharts `3.11.3`, PWA manifest (`src/app/manifest.ts`) & service worker (`public/sw.js`) |
| **Localization** | Custom typed catalog loader (`src/i18n/`) supporting `en`, `hi`, and `mr` with `Asia/Kolkata` timezone & INR formatting |
| **Backend Runtime** | Next.js Route Handlers (`src/app/api/**/*`), Zod `4.6.7` validation, `decimal.js` `10.6.0` monetary/quantity arithmetic (`src/shared/decimal/money.ts`) |
| **Database & ORM** | PostgreSQL (`kiranaos` dev, `kiranaos_test` test) via Prisma `6.19.3` (`prisma/schema.prisma`, 15 SQL migrations) with `pg_trgm` trigram search indexes |
| **Authentication & Security** | Argon2id (`@node-rs/argon2`), SHA-256 opaque `Session` tokens in `httpOnly` cookie `kirana_session`, CSRF same-origin proxy (`src/proxy.ts` + `assertSameOrigin`), `src/lib/security-headers.ts` (`CSP`, `X-Frame-Options: DENY`, `Permissions-Policy`), login rate limiter (`src/modules/auth/rate-limit.ts`), and HMAC phone-last-4 passbook verification (`src/modules/customers/passbook.service.ts`) |
| **Logging & Idempotency** | Redacting `pino` logger (`src/shared/logging/logger.ts`) and transactional PostgreSQL `IdempotencyRecord` (`withIdempotency` in `src/shared/idempotency/idempotency.ts`) |
| **Exports & Hardware** | `pdfkit` (invoice & P&L PDFs), `exceljs` (XLSX), formula-safe CSV exporter, `@zxing/browser` barcode scanning, ESC/POS Web Serial thermal printing, modular RS-232/HID/BLE weighing scale adapter, Meta Cloud API / BSP WhatsApp dispatcher |
| **Testing Infrastructure** | Vitest `5.1.2` (`45` test files across `tests/unit/` and `tests/integration/` running sequentially against isolated `DATABASE_URL_TEST`) + Playwright `1.66.0` (`tests/e2e/` Desktop Chrome & Mobile Pixel 5) |

---

## 2. Existing Business Modules (`src/modules/`)

| Module | Responsibilities | Reusability Assessment |
| :--- | :--- | :--- |
| `auth` | Password hashing, rate limiting, `Session` cookie lifecycle, 21-permission RBAC (`permissions.ts`), `bootstrapOwner`, `loginWithPassword` | **Needs SaaS refactor:** single-tenant bootstrap lock & ambiguous username lookup |
| `store` | Store settings (`service.ts`), Indian FY document numbering (`sequence.ts`), multi-branch switching & inter-branch transfers (`multistore.service.ts`) | **Partial multi-branch ready:** `Business` -> `Store` already exists; needs Tenant/Slug/SaaS plan support |
| `staff` | Staff CRUD, role/discount limits, session revocation, `LoginHistory`, cashier activity | **Needs refactor:** currently scoped to single `auth.storeId` (`user.storeId`) instead of Tenant/Branch memberships |
| `catalog` | Categories (hierarchical), `UnitOfMeasure`, `Product`, `ProductUnit` conversions, mass/volume safety, trigram POS lookup | **Directly reusable:** add storefront visibility/description/max-qty fields |
| `inventory` | `InventoryBalance` (`FOR UPDATE` row locking + optimistic `version`), Moving WAC, FEFO `InventoryBatch`, immutable `StockMovement` ledger, stock counts, restocking & forecasting | **Directly reusable core:** must be extended with `reservedQty` + `InventoryReservation` for online checkout |
| `pos` | `pricing.ts` (GST inclusive/exclusive, line/bill discounts, round-off), `sale.service.ts` (`COMPLETE`/`HELD`, `completeHeldSale`), `void.service.ts`, `return.service.ts`, weighing scale adapter | **Directly reusable:** online order fulfillment should delegate final invoicing & stock deduction here (replacing/releasing reservation) |
| `quick-entry` | High-speed counter billing (`SALE`, `UDHAAR` + partial `Paid Now`, `REPAYMENT`, batch mutations, USB barcode wedge) | **Preserved intact** (Merchant Dashboard only) |
| `customers` | Customer CRM, FIFO overdue ageing (`ageing.ts`), Udhaar ledger, `recordCustomerPayment`, `reverseCustomerPayment`, public `/khata/[token]` passbook | **Preserved intact; keep online shopper identity strictly separated from merchant Udhaar unless explicitly linked** |
| `suppliers` & `purchases` | Supplier ledger, POs, Goods Receipt, freight/GST capitalization vs ITC, purchase returns, payments, invoice OCR | **Preserved intact** (`storeId`-scoped) |
| `expenses` & `cashbook` | Expenses, void reversals, `OwnerTransaction` (Capital/Drawings), `CashRegisterSession`, `CashbookEntry` | **Preserved intact** (`storeId`-scoped) |
| `accounting` | Store Chart of Accounts seeding (`coa-seed.ts`), double-entry `JournalEntry`/`JournalLine`, `pnl.service.ts`, 7-invariant `reconciliation.service.ts` | **Directly reusable:** online sales fulfilled through `pos` automatically post balanced GL and pass all 7 invariants |
| `reports` & `dashboard` | 13 business reports, CSV/XLSX/PDF exports, GSTR-1/3B JSON/CSV (`gst-filing.service.ts`), Recharts analytics | **Directly reusable + extendable** with Online Order channel reporting |
| `whatsapp`, `voice`, `offline`, `printing` | Meta Cloud API / BSP auto-dispatch & retry, Push-to-Talk Hindi/Marathi/English voice billing, IndexedDB offline POS queue, ESC/POS & Code128 labels | **Preserved intact**; WhatsApp dispatcher reusable for online order notifications |

---

## 3. Current Database Schema & Relationships (`prisma/schema.prisma`)

KiranaOS currently defines **36 Prisma models** across 15 migrations:

1. **Tenant/Hierarchy Root (`Business` & `Store`):**
   - `Business` (`id`, `name`, `legalName`) is the parent of `Store` (`businessId`) and `StoreTransfer` (`businessId`).
   - Almost every operational table already carries a mandatory `storeId` FK referencing `Store(id)` with composite indexes and `@@unique([storeId, ...])` constraints (e.g., `Product @@unique([storeId, sku])`, `Sale @@unique([storeId, invoiceNumber])`, `Account @@unique([storeId, code])`).
2. **Tables WITHOUT direct `storeId` or `businessId`:**
   - **Global lookup/child line tables relying on parent FKs:**
     - `ProductUnit` (actually DOES have `storeId` + `@@unique([productId, unitId])` + `@@unique([storeId, unitBarcode])`),
     - `StockCountItem` (`sessionId` -> `StockCountSession`),
     - `JournalLine` (`journalEntryId` -> `JournalEntry`),
     - `PurchaseOrderItem` (`purchaseOrderId`), `PurchaseItem` (`purchaseId`), `PurchaseReturnItem` (`purchaseReturnId`),
     - `SaleItem` (`saleId`), `SalePayment` (`saleId`), `SalesReturnItem` (`salesReturnId`),
     - `StoreTransferItem` (`transferId` -> `StoreTransfer`, which is scoped to `businessId`).
   - **`LoginHistory`:** `storeId` is **nullable** (`String?`) because failed logins for nonexistent usernames log `storeId: null`.
3. **Global `@unique` Constraints to Review:**
   - `Store.code` (`@unique` globally) — suitable for internal store code, distinct from customer storefront URL `slug`.
   - `Session.tokenHash` (`@unique`) — cryptographically random SHA-256 hash.
   - `InventoryBalance.productId` (`@unique` + `@@unique([storeId, productId])`) — `productId` is UUID so safe, though tenant/store consistency should remain enforced.
   - `Customer.passbookToken` (`@unique`) — random token for `/khata/[token]`.
4. **No `tenantId` (`businessId`) Column on Operational Tables & No PostgreSQL RLS:**
   - Store-scoped tables reference `Store(id)` (`storeId`), not `Business(id)` (`tenantId`). Cross-branch or SaaS-level queries and PostgreSQL Row-Level Security (RLS) policies cannot filter directly by `tenantId` without joining `Store`.

---

## 4. Existing APIs & Routing Structure

- **Merchant APIs (`/api/v1/*`):** ~56 route handlers covering auth, bootstrap, store, multistore, staff, catalog, inventory, purchases, suppliers, POS sales/returns/voids, quick-entry batch, customers/payments, expenses, cashbook/register, reports/exports, finance reconciliation, voice, and WhatsApp outbox.
- **Public APIs (`/api/public/*`):**
  - `/api/health`
  - `/api/public/khata/[token]`, `/verify`, `/sales/[saleId]/pdf` (HMAC-locked customer passbook).
- **Proxy Middleware (`src/proxy.ts`):** Matches `/api/v1/:path*` and blocks cross-origin state-changing requests (`POST/PUT/PATCH/DELETE`).
- **UI Pages (`src/app/`):** 35 App Router pages; protected screens call `getBootstrapStatus()` -> redirect `/setup` if `needsInitialSetup` -> call `getServerAuthContext()` -> redirect `/login` if unauthenticated.

---

## 5. Single-Store & Single-Tenant Assumptions Identified in Code

Inspection of actual TypeScript source code surfaced **8 critical assumptions** that block true multi-tenant SaaS + Online Store operation:

1. **Global Setup Lock (`src/modules/auth/service.ts` lines 50–78):**
   - `getBootstrapStatus()` returns `needsInitialSetup: userCount === 0`.
   - `bootstrapOwner()` locks advisory key `77001` and throws `409 Conflict` whenever `tx.user.count() > 0`. Only **one** Kirana business can ever register via `/setup`.
2. **Ambiguous Multi-Tenant Login (`src/modules/auth/service.ts` lines 164–166):**
   - `User` enforces `@@unique([storeId, username])`, meaning Shop A and Shop B can both have username `"owner"` or `"cashier1"`.
   - However, `loginWithPassword()` runs `prisma.user.findFirst({ where: { username: input.username } })` **without any store code, tenant slug, or globally unique email/phone**. In a multi-tenant database, two stores sharing username `"owner"` would collide and log a user into the wrong shop or fail unpredictably!
3. **No `Tenant` / `UserMembership` / `StoreMembership` Model (`prisma/schema.prisma`):**
   - `User` has a single `storeId` FK (`User.storeId`), not a membership join table.
   - In `src/modules/store/multistore.service.ts`, switching branches (`switchSessionStore`) updates `Session.storeId` across stores within `current.businessId`, while `User.storeId` remains pinned to the original branch, and `listStaffMembers(storeId)` only lists users whose `User.storeId` matches the active branch (`src/modules/staff/staff.service.ts:33`). Non-owner multi-branch access and SaaS-wide owner memberships cannot be cleanly represented without `UserMembership`/`StoreMembership`.
4. **No SaaS Plan, Subscription, or Feature Entitlements:**
   - `Business` has no `slug`, `status`, `planCode`, or `Subscription` / `FeatureEntitlement` records. Online ordering features cannot be gated by subscription state.
5. **No Storefront Identity or Delivery Configuration on `Store`:**
   - `Store` lacks `slug` (for `/store/[slug]`), `storefrontEnabled`, `onlineOrderingEnabled`, `deliveryEnabled`, `pickupEnabled`, `minOrderAmount`, `deliveryFee`, `freeDeliveryAbove`, `serviceablePincodes`, `estimatedPrepMins`, `openingHoursJson`, `logoUrl`, `bannerUrl`, `description`, and branding fields.
6. **No Inventory Reservation Mechanism (`InventoryBalance`):**
   - `InventoryBalance` only tracks `onHandQty`. There is no `reservedQty`, `InventoryReservation` table, or reservation expiration worker—so simultaneous online checkouts and counter POS sales could oversell limited stock.
7. **No `OnlineOrder` Domain or Customer Storefront Auth:**
   - `Sale` represents finalized/held counter POS bills. It cannot cleanly model customer cart persistence, merchant Accept/Reject/Prepare/Dispatch/Deliver workflow, loose-weight approval prior to payment, independent payment lifecycle, or customer OTP identity separate from merchant Udhaar ledgers.
8. **No Tenant-Scoped Object Storage / Image Upload Path:**
   - `Product.imageUrl` is a plain `VarChar(500)` string with no standardized tenant-isolated asset storage or upload signing/validation (`tenants/{tenantId}/stores/{storeId}/...`).

---

## 6. Services Directly Reusable vs Components Requiring Modification

- **Directly Reusable Without Rewriting:**
  - `src/shared/decimal/money.ts`, `src/shared/idempotency/idempotency.ts`, `src/shared/errors/domain-error.ts`, `src/shared/logging/logger.ts`
  - `src/modules/pos/pricing.ts` (server-side tax/discount calculation for online carts & orders)
  - `src/modules/catalog/units.ts` (unit conversion & loose mass/volume validation)
  - `src/modules/accounting/accounting.service.ts`, `coa-seed.ts`, `pnl.service.ts`, `reconciliation.service.ts`
  - `src/modules/inventory/inventory.service.ts` (`increaseStock`, `deductStock`, `lockAndEnsureInventoryBalance`) — extended rather than duplicated
  - `src/modules/pos/sale.service.ts` (`finalizeSaleInTx` / `createSale`) — called once upon online order fulfillment/settlement
  - `src/modules/whatsapp/whatsapp.service.ts` — reused for order status alerts alongside POS bills
- **Components Requiring Modification:**
  - `prisma/schema.prisma` (add Tenant/SaaS/Membership/Entitlement/Storefront/CustomerAccount/Cart/OnlineOrder/Reservation models + `tenantId` scoping + RLS migration)
  - `src/modules/auth/*` (tenant-aware login via store code/slug or unique email/phone + membership verification + multi-tenant onboarding + entitlement context)
  - `src/modules/staff/*` & `src/modules/store/*` (membership-backed staff management, storefront settings, onboarding)
  - `src/modules/inventory/inventory.service.ts` & `src/modules/pos/sale.service.ts` (enforce `availableQty = onHandQty - reservedQty` where appropriate and release/consume reservations atomically)
  - `src/components/layout/sidebar.tsx` & merchant settings (add Online Orders & Storefront Settings gated by entitlement)

---

## 7. Key Migration & Architectural Risks

1. **Production Data Continuity:** Existing single-shop data (`kiranaos` DB) must be migrated in-place by creating a default Tenant from the existing `Business`, preserving every UUID, invoice number, stock movement, and GL journal entry, and verifying 7/7 `verifyIntegrity()` checks post-migration.
2. **Username Collisions on Multi-Tenant Login:** Existing `User` records only guarantee uniqueness per `storeId`; login MUST require store/business identifier (store code/slug or globally unique email/phone) before credential verification, while preserving backwards-compatible login UX for existing single-store users.
3. **Overselling & Double Stock Deduction:** Counter POS and Online Orders share `InventoryBalance`. Reserving at online checkout and deducting via `createSale` at fulfillment must **release** the reservation inside the exact same transaction as `deductStock` so stock is never deducted twice.
4. **Customer Identity vs Udhaar Mixing:** Online OTP customer accounts (`CustomerAccount`) must NOT auto-merge into `Customer` (Udhaar Khata) by phone number alone to prevent unverified credit exposure or cross-tenant leaks.
5. **Connection Pool & Transaction Contention:** Local PostgreSQL / PgBouncer setups require short transactions, deterministic lock ordering (`productId ASC`), and keeping external notifications (WhatsApp/OTP) strictly outside DB transactions.
