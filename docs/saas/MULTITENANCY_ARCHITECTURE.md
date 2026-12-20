# KiranaOS Multi-Tenant SaaS Architecture

## 1. Architectural Strategy

KiranaOS evolves from a single-installation business system into a **multi-tenant modular monolith** on **Next.js App Router + TypeScript + Prisma + PostgreSQL**.  
Multiple independent kirana businesses (**Tenants**) operate on one deployment while keeping every operational, inventory, financial, and customer record strictly isolated.

```mermaid
flowchart TB
  subgraph Clients["Client Surfaces"]
    MerchantUI["Merchant Dashboard PWA (/quick-entry, /pos, /orders, ...)"]
    StorefrontUI["Customer Online Store PWA (/store/[slug], /cart, /orders)"]
  end

  subgraph Edge["Edge & Auth Boundary"]
    Proxy["src/proxy.ts (CSRF & Tenant/Slug Sanitization)"]
    MerchantAuth["Merchant Auth (kirana_session + UserMembership + Entitlements)"]
    CustomerAuth["Customer Auth (kirana_cust_session + Storefront Context)"]
  end

  subgraph Services["Shared Modular Monolith (src/modules/)"]
    TenantSvc["tenant & entitlement"]
    CatalogInv["catalog & inventory (available = onHand - reserved)"]
    OrdersSvc["online-orders & checkout"]
    PosAcc["pos, cashbook & accounting (7-check reconciliation)"]
    NotifySvc["whatsapp & otp-provider"]
  end

  subgraph DB["PostgreSQL + Row-Level Security"]
    PG[("PostgreSQL (tenantId + storeId composite indexes & RLS)")]
  end

  MerchantUI --> Proxy --> MerchantAuth --> TenantSvc
  MerchantAuth --> CatalogInv & OrdersSvc & PosAcc & NotifySvc
  StorefrontUI --> Proxy --> CustomerAuth --> OrdersSvc & CatalogInv & NotifySvc
  OrdersSvc --> CatalogInv
  OrdersSvc --> PosAcc
  TenantSvc & CatalogInv & OrdersSvc & PosAcc --> PG
```

---

## 2. Core Tenant, Store & Membership Model

KiranaOS already has `Business` -> `Store`. Rather than introducing duplicate root entities, **`Business` is evolved into the canonical Tenant entity** (mapped directly to `Tenant` semantics via `Business` / `tenantId` naming in domain types while preserving existing `Business.id` primary keys):

| Entity | Role in Multi-Tenant SaaS | Initial MVP Rule | Future Branch Expansion |
| :--- | :--- | :--- | :--- |
| **`Tenant` (`Business`)** | Top-level isolated kirana business account (`slug`, `status`, `planCode`, `ownerEmail`) | 1 independent kirana business per tenant | Holds multiple branches, consolidated P&L, inter-branch transfers |
| **`Store`** | Physical shop / storefront (`tenantId`, `slug`, `code`, storefront config) | 1 store per tenant created at onboarding | Multiple `Store` rows per `Tenant`, each with own `store/[slug]` or shared catalog |
| **`UserMembership`** | Links a `User` identity to a `Tenant` with a `UserRole` (`OWNER`, `MANAGER`, `CASHIER`, `INVENTORY_MANAGER`) and `isActive` | Replaces implicit reliance on `User.storeId` | 1 user can manage multiple branches or belong to multiple tenants with explicit active context |
| **`StoreMembership`** | Explicit branch access grants (`membershipId`, `storeId`, optional branch role override) | Granted to the tenant's primary store | Granular cashier/manager scoping per branch |
| **`TenantSettings`** | Tenant-wide defaults (fiscal preferences, online order reservation TTL, currency/timezone) | Created on tenant onboarding | Per-tenant billing/compliance policies |
| **`Subscription` & `FeatureEntitlement`** | Tracks plan (`CORE`, `CORE_ONLINE`), status (`TRIAL`, `ACTIVE`, `PAST_DUE`, `SUSPENDED`), and boolean/limit entitlements (e.g., `online_store`, `max_stores`) | Checked on merchant online-order & public storefront routes | Supports future self-serve plan upgrades |

---

## 3. Tenant Identification & Authentication

### 3.1 Merchant Authentication (Zero Cross-Tenant Ambiguity)
Because two independent shops can choose identical usernames (e.g., `owner`, `ramesh`), authentication resolves the tenant explicitly:
1. **Login Form (`POST /api/v1/auth/login`):**
   - Accepts **`storeCode` (or `tenantSlug`) + `username` + `password`**, OR a globally unique **verified email/mobile** when unambiguous.
   - If a single-tenant convenience mode is needed on self-hosted single-shop installs (`SINGLE_TENANT_MODE` or only 1 active store exists), store code can auto-prefill/default cleanly without breaking existing flows.
   - Resolves `Store` -> `Tenant` -> `UserMembership` -> `StoreMembership`.
2. **Session Record (`Session`):**
   - Stores `userId`, `tenantId`, `storeId` (active store), `tokenHash`, `expiresAt`, `revokedAt`.
   - Never accepts `tenantId` or `storeId` from request headers, query strings, or JSON bodies to override authorization.
3. **Self-Serve Tenant Onboarding (`/onboarding` / `POST /api/v1/onboarding/tenant`):**
   - Replaces the global single-store `userCount === 0` gate while keeping `/setup` working cleanly for an empty DB's first tenant.
   - Creates `Tenant` (`Business`), primary `Store` (with unique storefront `slug`), `TenantSettings`, `Subscription` (`CORE` or `CORE_ONLINE` trial/configured), COA & unit defaults (`seedStoreDefaults`), `User`, `UserMembership`, `StoreMembership`, and `Session` in one atomic transaction.

### 3.2 Public Storefront Resolution (`/store/[slug]`)
- Public storefront routes resolve **only** via the URL `[slug]` (`Store.slug`, lowercase URL-safe unique slug like `shree-ganesh-kirana`).
- Rejects inactive stores (`isActive = false`), suspended tenants (`Tenant.status !== 'ACTIVE'`), or stores without `online_store` entitlement + `storefrontEnabled = true` (`404`/`403` cleanly without leaking existence of private shop data).
- Future custom domains map `Store.customDomain` -> `Store.id` via host header lookup table with verified TLS routing.

### 3.3 Customer Authentication (Strict Separation from Udhaar)
- Customers authenticate via mobile number + OTP (`OtpChallenge` + `CustomerAccount` scoped globally by verified phone, with `CustomerStoreProfile` per `storeId`).
- Separate cookie (`kirana_cust_session`) scoped to storefront customer routes (`/api/storefront/*`).
- OTP delivery goes through `OtpProvider` interface (`MockDevOtpProvider` in dev/test; SMS/WhatsApp provider configured via env vars in production—never hardcoded credentials).
- An online `CustomerAccount` is **never** automatically merged with merchant `Customer` (Udhaar Khata) by phone alone; optional Khata linking later requires explicit merchant verification + customer confirmation.

---

## 4. Authorization & Tenant Switching

- **Server-Side Guard Stack:** Every `/api/v1/*` route executes:
  1. `proxy.ts` same-origin check on mutating requests.
  2. `requireMerchantContext(permission, request)` -> verifies `Session` -> verifies `User.isActive` -> verifies `UserMembership` (`tenantId`, `isActive`) -> verifies `StoreMembership` (`storeId`, `isActive`) -> verifies `Tenant.status === 'ACTIVE'` -> asserts RBAC `permission`.
  3. Optional `requireEntitlement("online_store")` for SaaS add-on routes (e.g., `/api/v1/online-orders/*`, `/api/v1/storefront-settings`).
- **Tenant / Branch Switching:**
  - `switchSessionStore` validates that `targetStoreId` belongs to the authenticated `tenantId` **and** the user has an active `StoreMembership` (or Tenant `OWNER` membership) for `targetStoreId`. Cross-tenant switching is impossible.

---

## 5. Data Isolation Architecture

KiranaOS enforces **defense-in-depth** across three layers:
1. **Service Layer Scoping:** Every repository/service function receives `(ctx: TenantContext)` containing `{ tenantId, storeId, userId }` resolved from the verified session—never from client parameters.
2. **Prisma Composite Scoped Queries:** Every tenant/store operational model carries both `tenantId` and `storeId` with composite indexes (`@@index([tenantId, storeId, ...])`), and `findFirst`/`updateMany`/`deleteMany` filters include `{ tenantId, storeId }` rather than bare `{ id }`.
3. **PostgreSQL Row-Level Security (RLS):**
   - A transaction wrapper `withTenantTx(ctx, fn)` sets PostgreSQL transaction-local settings (`SET LOCAL app.current_tenant_id = ...; SET LOCAL app.current_store_id = ...;`).
   - RLS policies on tenant-scoped tables block `SELECT/INSERT/UPDATE/DELETE` whenever `tenantId` does not match `current_setting('app.current_tenant_id', true)` (unless explicitly running inside an audited system/public resolver transaction setting `app.public_store_id`).

---

## 6. Supporting Infrastructure Boundaries

- **File Storage:** Introduce a `StorageAdapter` abstraction (`LocalDiskStorageAdapter` for self-hosted / dev, `S3CompatibleStorageAdapter` via env config for cloud). All uploaded assets (store logo, banner, product images) live strictly under `tenants/{tenantId}/stores/{storeId}/{category}/{uuid}.{ext}` with MIME & size validation and zero cross-tenant path traversal.
- **Background Jobs:** Keep background workflows inside the modular monolith initially using PostgreSQL-backed idempotent sweeps (e.g., reservation expiry sweeper triggered lazily/cron via internal job runner `expireStaleReservations()`, plus WhatsApp retry queue) rather than introducing Redis/BullMQ prematurely.
- **Caching:** Do not introduce shared cross-tenant in-memory caches without explicit `tenantId:storeId:` cache key prefixes; prefer PostgreSQL indexed reads + Next.js dynamic SSR (`force-dynamic`) for mutable stock/order state so stale inventory is never shown.
- **Auditing:** Retain `AuditLog` (`tenantId`, `storeId`, `actorUserId`) for all merchant config changes, online order accepts/rejects/cancellations, price overrides, weight adjustments, and refunds.

---

## 7. Future Multiple-Branch Support

Because `Tenant` (`Business`) sits cleanly above `Store` and `UserMembership`/`StoreMembership` decouples users from a single store:
- Today's SaaS tier defaults to **1 Tenant = 1 Store** (`max_stores = 1`), compatible with existing `Business -> Store` records.
- Upgrading a tenant's entitlement (`max_stores > 1`) immediately activates multi-branch creation, `StoreMembership` staff assignment across branches, consolidated `Tenant` P&L, and existing `StoreTransfer` inventory workflows—without any schema rewrite.
