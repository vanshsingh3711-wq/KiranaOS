# KiranaOS Multi-Tenant Security Specification

## 1. Threat Model & Core Security Principle

KiranaOS serves competing neighborhood kirana stores and their retail shoppers from shared application servers and a shared PostgreSQL database.  
**Cardinal Rule:** No request—merchant, customer, public, or background—may read, infer, mutate, or delete data belonging to another tenant.

---

## 2. Tenant Authorization Model

### 2.1 Merchant Requests (`/api/v1/*`)
- **Zero Trust on Client Inputs:** Any `tenantId`, `businessId`, or `storeId` sent in query strings, JSON bodies, or custom headers MUST be ignored for authorization.
- **Verified Context Resolution (`requireMerchantContext`):**
  1. Read opaque `kirana_session` HTTP-only cookie -> SHA-256 lookup in `Session`.
  2. Verify session is unrevoked, unexpired, and belongs to an active `User`, `Tenant` (`status = 'ACTIVE'`), and `Store` (`isActive = true`).
  3. Verify active `UserMembership` (`tenantId`, `userId`) and `StoreMembership` (`membershipId`, `storeId`)—or `OWNER` membership within the same `tenantId`.
  4. Verify RBAC permission (`src/modules/auth/permissions.ts`) and SaaS entitlement (`requireEntitlement` for Online Store / Multi-Branch features).
- **Scoped Resource Lookup Pattern:** Every lookup by resource ID (`saleId`, `productId`, `customerId`, `orderId`, etc.) uses `where: { id, tenantId, storeId }` (never `findUnique({ where: { id } })`), returning `404 Not Found` (not `403`, avoiding cross-tenant resource-existence enumeration).

### 2.2 Public Storefront & Customer Requests (`/api/public/store/[slug]/*` & `/api/storefront/*`)
- Store resolution strictly looks up `Store` by unique URL `slug` where `isActive = true`, `storefrontEnabled = true`, `Tenant.status = 'ACTIVE'`, and `FeatureEntitlement("online_store") = true`.
- Customer sessions (`kirana_cust_session`) authenticate `CustomerAccount` ONLY; they carry **zero** merchant privileges and are rejected by all `/api/v1/*` routes.
- Customer APIs accessing orders or carts MUST filter by `{ customerAccountId, storeId, tenantId }`. A customer viewing `/store/shop-a` cannot list orders placed at `/store/shop-b` unless viewing their own global account history explicitly grouped per store, and can NEVER view another customer's order, phone, or address.

---

## 3. Database Query Isolation & PostgreSQL Row-Level Security (RLS)

1. **Application Layer Enforcement:**
   - Centralize DB access via `getTenantPrisma(ctx)` / `withTenantTx(ctx, callback)` helpers that inject `{ tenantId, storeId }` and execute PostgreSQL `SET LOCAL`.
   - All multi-tenant repository methods accept `TenantScope` (`{ tenantId: string; storeId: string }`) as their first parameter.
2. **PostgreSQL Row-Level Security (RLS):**
   - Enable RLS on every tenant-owned table (`Product`, `InventoryBalance`, `StockMovement`, `Sale`, `SaleItem`, `Customer`, `CustomerLedgerEntry`, `Supplier`, `Purchase`, `Expense`, `JournalEntry`, `JournalLine`, `OnlineOrder`, `OnlineOrderItem`, `AuditLog`, etc.).
   - Policy logic:
     ```sql
     CREATE POLICY tenant_isolation ON "Sale"
       USING ("tenantId"::text = current_setting('app.current_tenant_id', true))
       WITH CHECK ("tenantId"::text = current_setting('app.current_tenant_id', true));
     ```
   - Fail-closed default: If `app.current_tenant_id` is unset or empty, the policy returns **0 rows** and rejects writes.
   - Public storefront & login resolvers run under explicitly scoped minimal read helpers (e.g., `app.public_store_id` policy for active `storefrontEnabled` stores) or controlled auth-lookup functions (`SECURITY DEFINER` scoped strictly to login credential resolution, returning no business records).

---

## 4. Customer Privacy & Udhaar Isolation

- **No Implicit Phone-Based Udhaar Merging:** If a customer signs in via OTP with `+919876543210` on Shop A's online store, they do NOT automatically see Shop A's merchant-maintained Udhaar Khata balances (nor does Shop B see their Shop A orders).
- **Separate Khata Passbook Security:** Existing `/khata/[token]` links stay protected by per-customer cryptographic tokens + HMAC-signed phone-last-4 unlock cookies (`passbook.service.ts`), scoped to that merchant's customer record.
- **PII Protection:** Customer addresses, phone numbers, and order details are excluded from public catalog payloads and stripped from unauthenticated caches and structured Pino logs (`redact` paths expanded for OTP codes, phone tokens, customer session tokens).

---

## 5. Storage & Background Job Isolation

- **Object/File Storage:**
  - Strict key namespacing: `tenants/{tenantId}/stores/{storeId}/branding/...` and `tenants/{tenantId}/stores/{storeId}/products/...`.
  - Reject path traversal (`..`, URL-encoded slashes) and validate magic bytes + MIME (`image/png`, `image/jpeg`, `image/webp`) + size caps (`<= 2 MB`).
  - Invoices / PDFs served exclusively through tenant-authorized handlers verifying ownership of `(tenantId, storeId, resourceId)`.
- **Background Jobs (Reservation Expiry, Auto-WhatsApp, Cleanup):**
  - Every background job iterates tenant/store-by-tenant or processes queued rows carrying explicit `(tenantId, storeId)` and executes mutations inside `withTenantTx({ tenantId, storeId }, ...)` so one tenant's job failure or context never leaks into another tenant's execution.

---

## 6. Cross-Tenant Attack Scenarios & Mitigations

| Attack Scenario | Mitigation |
| :--- | :--- |
| **IDOR on `/api/v1/sales/[id]` or `/api/v1/online-orders/[id]`** | Session resolves `(tenantId, storeId)` server-side; queries filter `{ id, tenantId, storeId }` + PostgreSQL RLS rejects cross-tenant UUIDs (`404`). |
| **Client spoofing `tenantId` / `storeId` in request body or header** | Zod schemas omit/strip `tenantId` & `storeId`; handlers always pass `ctx.tenantId` & `ctx.storeId` from verified `Session`. |
| **Username collision across tenants (`owner` in Shop A vs Shop B)** | Login requires Store Code / Storefront Slug alongside username (or globally unique email/phone) before Argon2 password verification. |
| **Switching to another tenant's branch via `/api/v1/stores/switch`** | `switchSessionStore` requires `targetStore.businessId === ctx.tenantId` AND verified `StoreMembership` / `OWNER` role in `ctx.tenantId`. |
| **Online cart mixing products from Shop A and Shop B** | `OnlineCart` has `(storeId, customerAccountId)` key; checkout validates every `productId` belongs to `{ tenantId, storeId, isActive: true, onlineVisible: true }`. |
| **Price or delivery-fee tampering in checkout JSON** | Checkout API ignores frontend totals/prices and recalculates all line prices, GST, discounts, and delivery fees strictly from DB records via `pricing.ts`. |
| **Privilege escalation from Customer cookie to Merchant API** | Distinct cookie names (`kirana_cust_session` vs `kirana_session`) backed by separate tables (`CustomerSession` vs `Session`). |
| **Brute-force OTP guessing or spam** | Rate-limited OTP requests per phone + IP, hashed 6-digit OTP (`SHA-256` with salt/pepper), max 5 verification attempts per challenge, 5-minute TTL. |

---

## 7. Security Verification Plan

- Mandatory automated cross-tenant integration suite (`tests/integration/tenant-isolation.test.ts`):
  - Spin up Tenant A (`Shop A`) and Tenant B (`Shop B`) in live PostgreSQL (`kiranaos_test`).
  - Attempt every read, write, void, return, export, upload, branch switch, online order action, and public storefront call using Tenant A credentials against Tenant B IDs — assert `403` / `404` and zero side effects.
  - Test PostgreSQL RLS enforcement directly via raw/Prisma queries confirming cross-tenant queries return `0` rows.
  - Test same-username login isolation across Shop A and Shop B.
