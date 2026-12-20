# KiranaOS Smart Product Recommendation Engine — API Specification

**Status:** Phase 0 Design Specification  
**Conventions:** Matches existing KiranaOS envelope `{ ok: true, data, meta? }` / `{ ok: false, error: { code, message, requestId? } }`, `assertSameOrigin` CSRF guard on mutating routes (`src/proxy.ts` + handler), strict tenant resolution from verified session/slug (never trust client `tenantId`/`storeId`), and zero `purchasePrice`/cost exposure on public endpoints.

---

## 1. Public Storefront Recommendation Endpoints

All public endpoints verify the store via `resolvePublicStoreBySlug(slug)` (`isActive && storefrontEnabled && online_store` entitlement). On internal failure or timeout, storefront routes degrade gracefully (returning empty `items: []` with `fallbackUsed: true` or handled client-side so checkout/browsing never breaks).

### 1.1 `GET /api/public/store/[slug]/recommendations`
Unified endpoint returning recommendations for a single semantic type (used lazily by homepage, PDP, cart, and search).

**Query Params:**
- `type` *(required)*: `SIMILAR_PRODUCTS` | `FREQUENTLY_BOUGHT_TOGETHER` | `COMPLETE_YOUR_BASKET` | `BUY_AGAIN` | `POPULAR_IN_STORE` | `PERSONALIZED`
- `productId` *(uuid, required for `SIMILAR_PRODUCTS` & `FREQUENTLY_BOUGHT_TOGETHER`)*
- `categoryId` *(uuid, optional — biases `POPULAR_IN_STORE` / search related products)*
- `q` *(string, max 120, optional — search context)*
- `limit` *(int `1..24`, default `8`)*
- `excludeCart` *(`"true" | "false"`, default `"true"` for `COMPLETE_YOUR_BASKET`, `"false"` otherwise)*

**Auth / Identity:**
- Works for both **guests** (reads opaque `kirana_rec_vid` cookie + per-store guest cart `kirana_guest_{storeId8}`) and **authenticated shoppers** (`kirana_cust_session`).
- Zero PII returned.

**Response (`200 OK`):**
```json
{
  "ok": true,
  "data": {
    "type": "FREQUENTLY_BOUGHT_TOGETHER",
    "impressionGroupId": "d7b3a9f2-...",
    "algorithm": "market_basket_v1",
    "fallbackUsed": false,
    "label": "Frequently Bought Together",
    "items": [
      {
        "product": {
          "id": "...",
          "name": "Parle-G Gold Biscuit 80g",
          "sellingPrice": "10.00",
          "mrp": "10.00",
          "imageUrl": "/api/public/assets/tenants/.../products/....jpg",
          "stockStatus": "IN_STOCK",
          "isLoose": false,
          "loosePresets": []
        },
        "position": 1,
        "score": 0.7842,
        "algorithm": "market_basket_v1",
        "reasonCode": "CO_PURCHASE",
        "reasonLabel": "Bought together with Red Label Tea",
        "metrics": {
          "pairCount": 14,
          "confidence": 0.42,
          "lift": 2.31
        }
      }
    ]
  }
}
```
*(Every `product` matches the existing `PublicProductDto` returned by `mapPublicProductDto()`, so `StorefrontProductCard` can render it directly!)*

### 1.2 `GET /api/public/store/[slug]/recommendations/bundle`
Optional batch endpoint for initial storefront page hydration (e.g., Homepage requests `sections=POPULAR_IN_STORE,PERSONALIZED,BUY_AGAIN`, PDP requests `sections=SIMILAR_PRODUCTS,FREQUENTLY_BOUGHT_TOGETHER&productId=...`).

- Executes each requested section independently via `Promise.allSettled` so one section failing never blocks the others.
- Caps `limit` at `12` per section.

### 1.3 `POST /api/public/store/[slug]/events`
Non-blocking telemetry endpoint recording browsing, search, cart, click, and impression events.

**CSRF:** `assertSameOrigin(request)` enforced.  
**Rate Limit:** Lightweight per-visitor/IP burst guard (`120 events / min`).  
**Request Body (Zod-validated, accepts single event or batch up to `25` events):**
```json
{
  "events": [
    {
      "eventType": "RECOMMENDATION_CLICKED",
      "clientEventId": "evt_01J...",
      "productId": "uuid",
      "recommendationType": "COMPLETE_YOUR_BASKET",
      "algorithm": "market_basket_v1",
      "sourceProductId": "uuid",
      "impressionId": "uuid",
      "position": 2
    }
  ],
  "impressions": [
    {
      "impressionGroupId": "uuid",
      "recommendationType": "POPULAR_IN_STORE",
      "algorithm": "popularity_30d_v1",
      "fallbackUsed": false,
      "items": [
        { "productId": "uuid", "position": 1, "reasonCode": "BEST_SELLER" }
      ]
    }
  ]
}
```
- **Deduplication:** Duplicate `clientEventId` inside the same `storeId` is silently ignored (`202 Accepted` `{ accepted: n, deduplicated: m }`).
- **Validation:** Every referenced `productId` / `sourceProductId` must belong to the resolved `storeId`; invalid/cross-tenant IDs are rejected/dropped without leaking whether they exist elsewhere.
- **Anonymous Cookie:** If no `kirana_rec_vid` cookie exists, server mints an opaque random UUID cookie (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=90 days`, `Secure` when `COOKIE_SECURE=true`).
- **Server-side Purchase Attribution:** `PRODUCT_PURCHASED` events are written **server-side** (post-commit best-effort hook inside online order delivery/checkout), never blindly trusted from client browsers.

---

## 2. Merchant Configuration, Curation & Analytics Endpoints (`/api/v1/recommendations/*`)

All merchant routes require:
- Verified merchant session (`requirePermission(...)`).
- Active SaaS entitlement (`requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE)`).
- Strict tenant/store scoping via `withTenantTx({ tenantId: auth.tenantId, storeId: auth.storeId }, ...)`.
- Cross-tenant resource IDs return `404 Not Found`.

### 2.1 `GET /api/v1/recommendations/config`
- **Permission:** `store:settings` or `product:read`
- Returns store's `RecommendationConfig`, `lastComputedAt`, and active `MerchantRecommendationRule` / `ProductRelation` counts.

### 2.2 `PATCH /api/v1/recommendations/config`
- **Permission:** `store:settings`
- Updates `enabledTypes`, `maxItemsPerSection`, `lookbackDays`, `minPairCount`, `minSupport`, `minConfidence`, `minLift`, `contentWeightsJson`, `hybridWeightsJson`.
- Records `AuditLog(RECOMMENDATION_CONFIG_CHANGED)`.

### 2.3 `GET /api/v1/recommendations/rules` | `POST /api/v1/recommendations/rules` | `DELETE /api/v1/recommendations/rules/[id]`
- **Permission:** `store:settings` (read allowed for `MANAGER` via `product:write`)
- Manage `PIN`, `EXCLUDE`, and `PROMOTE` overrides (optionally scoped to a specific `recommendationType`, `sourceProductId`, and `startsAt`/`endsAt` schedule).
- Validates `targetProductId` (and optional `sourceProductId`) belong to `auth.storeId`.
- Records `AuditLog(RECOMMENDATION_CONFIG_CHANGED)`.

### 2.4 `GET /api/v1/recommendations/relations` | `POST /api/v1/recommendations/relations` | `DELETE /api/v1/recommendations/relations/[id]`
- **Permission:** `product:write`
- Manage explicit `ProductRelation` edges (`SIMILAR`, `COMPLEMENTARY`, `PROMOTIONAL`) — e.g. shopkeeper configures `"Tata Salt -> Aashirvaad Atta"` or `"Red Label Tea -> Parle-G"` for immediate cold-start cross-selling.
- Rejects `sourceProductId === targetProductId` (`400`) and cross-tenant product IDs (`404`).

### 2.5 `POST /api/v1/recommendations/recompute`
- **Permission:** `store:settings`
- Triggers a tenant-scoped recomputation of `ProductPopularity`, `ProductCoPurchase`, `ProductRecommendation` (`SIMILAR_PRODUCTS`), and `CustomerRecommendationProfile` (idempotent, returns summary counts & duration).
- Rate-limited (e.g., max 1 manual run per 60 seconds per store) to prevent DB spikes.

### 2.6 `GET /api/v1/recommendations/analytics`
- **Permission:** `finance:view_pnl` or `store:settings`
- **Query Params:** `from`, `to` (defaults to last 30 days, `Asia/Kolkata`), `type` (optional filter).
- **Returns Aggregated Metrics Only (NO raw customer browsing history!):**
  - `summary`: `impressions`, `clicks`, `ctr`, `attributedCartAdds`, `addToCartRate`, `attributedOrders`, `conversionRate`, `attributedRevenue`, `attributedAov`, `revenuePerVisitor`.
  - `byType[]`: breakdown across all 6 `RecommendationType` buckets.
  - `topPairs[]`: top `ProductCoPurchase` pairs (`sourceName`, `targetName`, `pairCount`, `support`, `confidence`, `lift`).
  - `disclaimer`: `"Attributed revenue reflects purchases following recommendation clicks/impressions and is distinct from incremental A/B lift."`

---

## 3. Error Codes & Status Semantics

| HTTP | Error Code | Scenario |
| :---: | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Invalid `type`, self-referencing `ProductRelation`, invalid weights/thresholds |
| `401` | `UNAUTHENTICATED` | Missing merchant session on `/api/v1/recommendations/*` |
| `403` | `FORBIDDEN` | Missing RBAC permission, missing `online_store` entitlement, or cross-origin POST |
| `404` | `NOT_FOUND` | Disabled/unknown storefront slug, or cross-tenant rule/relation/product ID |
| `429` | `RATE_LIMITED` | Event beacon flood or repeated manual recompute within cooldown |
