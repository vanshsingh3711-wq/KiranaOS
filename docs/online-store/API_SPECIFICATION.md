# KiranaOS Multi-Tenant & Online Store — API Specification

## 1. API Namespaces & Auth Boundaries

| Prefix | Audience | Auth & Isolation Mechanism |
| :--- | :--- | :--- |
| `/api/v1/*` | Authenticated Merchant Staff | `proxy.ts` same-origin check + `kirana_session` cookie -> `requireMerchantContext(permission)` (`tenantId`, `storeId`, `UserMembership`, `StoreMembership`, optional `requireEntitlement`) |
| `/api/v1/onboarding/*` | New Merchant Business Signup | Public rate-limited POST creating isolated `Tenant` + `Store` + `Owner` + `Subscription` |
| `/api/public/store/[slug]/*` | Public Storefront & Customer Actions | Storefront resolved strictly by `[slug]`; mutating customer endpoints require same-origin + optional `kirana_cust_session` HTTP-only cookie (`CustomerAccount`) |

All endpoints use KiranaOS's standard response envelope (`{ ok: true, data, meta? }` / `{ ok: false, error: { code, message, details? } }`) and `Idempotency-Key` header (`8–128` chars) on state-changing financial/order submissions.

---

## 2. SaaS Onboarding, Auth & Entitlement Endpoints (`/api/v1/`)

| Method & Path | Auth | Request / Behavior | Response |
| :--- | :--- | :--- | :--- |
| `POST /api/v1/onboarding/tenant` | Public (rate-limited) | `{ businessName, ownerName, storeName, storeSlug?, phone, email?, username, password, gstRegistrationType, gstin?, planCode? }` — creates Tenant, Store, Membership, Entitlements, COA defaults, Owner session | `201` `{ user, tenant, store }` |
| `POST /api/v1/auth/login` | Public (rate-limited) | `{ storeCode?, tenantSlug?, username, password }` — disambiguates multi-tenant login via store code/slug (auto-resolves only when globally unique or single store) | `200` `{ user, store, tenant, entitlements }` |
| `GET /api/v1/tenant/entitlements` | Merchant (`auth`) | Returns active subscription plan, `online_store` flag, `max_stores`, storefront status | `200` `{ planCode, status, features }` |
| `GET / PATCH /api/v1/storefront-settings` | `store:settings` + `online_store` | Read/update `slug`, `storefrontEnabled`, `onlineOrderingEnabled`, `deliveryEnabled`, `pickupEnabled`, `minOrderAmount`, `deliveryFee`, `freeDeliveryAbove`, `serviceablePincodes`, `estimatedPrepMins`, `openingHoursJson`, `logoUrl`, `bannerUrl`, `description` | `200` `StorefrontSettingsDto` |
| `POST /api/v1/uploads/store-asset` | `store:settings` or `product:write` | Multipart image upload (`<= 2 MB`, PNG/JPEG/WEBP) saved strictly under `tenants/{tenantId}/stores/{storeId}/...` | `201` `{ url, storageKey }` |

---

## 3. Public Storefront & Customer Auth Endpoints (`/api/public/store/[slug]/`)

| Method & Path | Auth | Request / Behavior | Response |
| :--- | :--- | :--- | :--- |
| `GET /api/public/store/[slug]` | Public | Store metadata, open/closed status, delivery/pickup settings, categories (`onlineVisible` active products count) | `200` `PublicStoreDto` |
| `GET /api/public/store/[slug]/products` | Public | Query: `q`, `categoryId`, `looseOnly`, `page`, `pageSize` -> returns active `onlineVisible` SKUs with units, pricing, and `availableQty = max(0, onHandQty - reservedQty)` (no cost/purchase price!) | `200` `{ items, meta }` |
| `GET /api/public/store/[slug]/products/[productId]` | Public | Single product detail + unit options + stock availability scoped to `[slug]` store | `200` `PublicProductDto` |
| `POST /api/public/store/[slug]/auth/otp/request` | Public (rate-limited) | `{ phone }` -> normalizes Indian mobile, issues 6-digit OTP via `OtpProvider`, sets challenge TTL (5 min) | `200` `{ challengeId, expiresInSec, devOtpPreview? }` *(dev/test only)* |
| `POST /api/public/store/[slug]/auth/otp/verify` | Public | `{ challengeId, phone, otp, fullName? }` -> verifies hashed OTP (max 5 attempts), creates/loads `CustomerAccount`, sets `kirana_cust_session` cookie | `200` `{ customerAccount }` |
| `POST /api/public/store/[slug]/auth/logout` | Customer | Revokes `CustomerSession` & clears cookie | `200` `{ ok: true }` |
| `GET / POST / PATCH / DELETE /api/public/store/[slug]/addresses` | Customer | CRUD `CustomerAddress` rows belonging to authenticated `customerAccountId`, validates pincode format | `200` / `201` |

---

## 4. Cart & Checkout Endpoints (`/api/public/store/[slug]/`)

| Method & Path | Auth | Request / Behavior | Response |
| :--- | :--- | :--- | :--- |
| `GET /api/public/store/[slug]/cart` | Guest token or Customer | Returns active cart for THIS store with **live server-recalculated** line totals, availability checks, delivery fee estimate, and warnings | `200` `StorefrontCartDto` |
| `PUT /api/public/store/[slug]/cart/items` | Guest token or Customer | `{ productId, unitId, unitQty }` (`0` removes item) -> verifies product belongs to this store & respects `maxOrderQty` and `availableQty` | `200` `StorefrontCartDto` |
| `POST /api/public/store/[slug]/checkout` | Customer + `Idempotency-Key` | `{ fulfillmentType: "DELIVERY" \| "PICKUP", addressId?, paymentMethod: "COD" \| "PAY_AT_STORE", notes? }` -> ignores any frontend price; validates store open/ordering enabled, min order, pincode serviceability; locks `InventoryBalance` in `productId ASC` order; creates `OnlineOrder` (`PENDING`) + `InventoryReservation` records | `201` `OnlineOrderDto` |

---

## 5. Customer Order Tracking & Approval Endpoints

| Method & Path | Auth | Request / Behavior | Response |
| :--- | :--- | :--- | :--- |
| `GET /api/public/store/[slug]/orders` | Customer | Lists customer's orders for this storefront (`page`, `pageSize`) | `200` `{ items, meta }` |
| `GET /api/public/store/[slug]/orders/[orderId]` | Customer | Order details, items, weight adjustments, timeline events, linked invoice summary if fulfilled | `200` `OnlineOrderDetailDto` |
| `POST /api/public/store/[slug]/orders/[orderId]/cancel` | Customer + `Idempotency-Key` | `{ reason? }` -> permitted in `PENDING`/`ACCEPTED`; releases `InventoryReservation` atomically | `200` `OnlineOrderDto` |
| `POST /api/public/store/[slug]/orders/[orderId]/approve-adjustment` | Customer + `Idempotency-Key` | `{ approve: boolean }` -> accepts merchant weight/substitution delta or cancels affected item/order | `200` `OnlineOrderDto` |
| `POST /api/public/store/[slug]/orders/[orderId]/reorder` | Customer | Copies available order items back into active storefront cart | `200` `StorefrontCartDto` |

---

## 6. Merchant Online Orders Endpoints (`/api/v1/online-orders/`)

All routes require `requireMerchantContext(...)` + `requireEntitlement("online_store")`:

| Method & Path | Permission | Action & Invariants |
| :--- | :--- | :--- |
| `GET /api/v1/online-orders` | `pos:sell` | Paginated merchant order queue filtered by `status`, `fulfillmentType`, `paymentStatus`, `search` |
| `GET /api/v1/online-orders/[id]` | `pos:sell` | Full order detail scoped by `{ id, tenantId, storeId }` |
| `POST /api/v1/online-orders/[id]/accept` | `pos:sell` | `PENDING -> ACCEPTED`; extends reservation until fulfillment or marks ready for packing |
| `POST /api/v1/online-orders/[id]/reject` | `pos:sell` | `PENDING -> REJECTED`; releases `InventoryReservation` + logs `AuditLog` |
| `PATCH /api/v1/online-orders/[id]/prepare` | `pos:sell` | Transitions `ACCEPTED -> PREPARING`; updates actual weighed quantities (`actualUnitQty`) or item substitutions (`substituteProductId`), triggers `requiresCustomerApproval` if total increases |
| `POST /api/v1/online-orders/[id]/ready-pickup` | `pos:sell` | `PREPARING -> READY_FOR_PICKUP` (blocked if `requiresCustomerApproval === true`) |
| `POST /api/v1/online-orders/[id]/dispatch` | `pos:sell` | `PREPARING -> DISPATCHED` (records rider/courier note) |
| `POST /api/v1/online-orders/[id]/deliver` | `pos:sell` | Transitions `READY_FOR_PICKUP \| DISPATCHED -> DELIVERED`, optionally records `paymentCollected: { method, amount }` (`UNPAID -> PAID`), consumes `InventoryReservation`, and calls `createSale()` **once** inside one transaction |
| `POST /api/v1/online-orders/[id]/cancel` | `pos:void_sale` | Cancels order, releases reservation or reverses `Sale` if already finalized |
| `POST /api/v1/online-orders/[id]/refund` | `pos:sales_return` | Marks/executes refund for `PAID` cancelled orders (`REFUND_PENDING` -> `REFUNDED`) |

---

## 7. Standard Error Codes & Idempotency

- Reuse KiranaOS `DomainError` codes (`VALIDATION_ERROR` 400, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `INSUFFICIENT_STOCK` 409, `RATE_LIMITED` 429) plus add `ONLINE_ORDERING_DISABLED` (403/409), `MIN_ORDER_NOT_MET` (400), `PINCODE_NOT_SERVICEABLE` (400), `APPROVAL_REQUIRED` (409).
- Public storefront mutating endpoints (`checkout`, `cancel`, `approve-adjustment`) use `IdempotencyRecord` keyed by `(storeId, key, endpoint)`.
