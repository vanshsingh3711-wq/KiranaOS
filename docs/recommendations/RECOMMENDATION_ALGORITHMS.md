# KiranaOS Smart Product Recommendation Engine — Algorithms & Scoring

**Status:** Phase 0 Design Specification  
**Design Principle:** Explainable, configurable, deterministic algorithms with explicit cold-start fallbacks and semantic separation between alternatives and complements.

---

## 1. Semantic Recommendation Types

| Type Key | Storefront Surface | Semantic Goal | Excludes Cart? | Excludes Current SKU? |
| :--- | :--- | :--- | :---: | :---: |
| `SIMILAR_PRODUCTS` | Product Detail (PDP) | **Alternatives / Substitutes** (same need, different brand or pack size) | No | Yes |
| `FREQUENTLY_BOUGHT_TOGETHER` | Product Detail (PDP) | **Complements** historically bought in the same basket | Optional | Yes |
| `COMPLETE_YOUR_BASKET` | Shopping Cart | **Complements** across the *whole* cart (`bread + butter -> jam`) | **Yes (always)** | N/A |
| `BUY_AGAIN` | Homepage (signed-in) | **Repeat staples** ordered previously by this `CustomerAccount` | Optional | N/A |
| `POPULAR_IN_STORE` | Homepage & Empty Search | **Store-specific demand** (best sellers, trending, category leaders) | Optional | N/A |
| `PERSONALIZED` | Homepage & Search | **Hybrid affinity** combining views, searches, cart, purchases, similarity | Optional | N/A |

---

## 2. Algorithm 1: Content-Based Filtering (`ContentBasedRecommender`)

Used primarily for **`SIMILAR_PRODUCTS`** and cold-start fallback when transaction history is sparse.

### Feature Extraction (from existing `Product`, `Category`, `ProductUnit`)
- **Category & Subcategory:** `product.categoryId` and `product.category.parentId`.
- **Brand:** Normalized lowercase `product.brand` (trimmed, stripped punctuation).
- **Product Type / Core Tokens:** Normalized tokens extracted from `product.name` + `product.searchAliases` (Hinglish/Marathi keywords like `chawal`, `dal`, `atta`, `tel`, `namak`, `chini`, `biscuit`), removing stopwords (`loose`, `fresh`, `pack`, `pouch`, `bottle`, `kg`, `g`, `gm`, `ml`, `l`, `ltr`, `pcs`, `pkt`, `₹`, numbers).
- **Measurement & Loose Flag:** `measurementType` (`COUNT`/`MASS`/`VOLUME`/`OTHER`) and `isLoose`.
- **Normalized Pack Size:** Derived from `ProductUnit.factorToBase` (in base unit `g`, `ml`, or `pcs`) or regex parsed from `Product.name` (e.g., `500g` → `500`, `1kg` → `1000`, `1L` → `1000`, `5kg` → `5000`).
- **Effective Price:** `product.onlinePriceOverride ?? product.sellingPrice` normalized per default sale unit.

### Similarity Formula (Score ∈ `[0, 1]`)

$$S_{\text{content}}(a, b) = \sum_{k} w_k \cdot s_k(a, b)$$

Default configurable weights ($\sum w_k = 1.00$):

| Feature Signal | Weight $w_k$ | Scoring Function $s_k(a, b)$ |
| :--- | :---: | :--- |
| **Category / Subcategory Match** | `0.30` | `1.0` same exact `categoryId`; `0.6` sibling under same `parentId` or parent-child pair; `0.0` otherwise |
| **Token / Tag / Alias Overlap** | `0.25` | Jaccard similarity $\frac{|T_a \cap T_b|}{|T_a \cup T_b|}$ over normalized name + `searchAliases` + optional `tags` |
| **Price Proximity** | `0.15` | $\max\left(0,\; 1 - \frac{|P_a - P_b|}{\max(P_a, P_b, 1)}\right)$ |
| **Brand Match** | `0.12` | `1.0` same non-empty brand; `0.0` otherwise *(Note: for "switch alternative" diversity, brand rank boost is soft so competing brands surface too — e.g. `Tata Salt` shows both other salt brands AND other Tata Salt sizes)* |
| **Measurement / Loose Compatibility** | `0.10` | `1.0` same `measurementType` & `isLoose`; `0.6` same `measurementType`; `0.0` otherwise |
| **Pack Size Proximity** | `0.08` | For compatible domains (`MASS`/`VOLUME`/`COUNT`), $\max\left(0,\; 1 - \frac{|\ln(\text{size}_a) - \ln(\text{size}_b)|}{\ln(10)}\right)$ (within 10× ratio) |

**Minimum Threshold:** Candidate must satisfy `score >= 0.25` (configurable). Products with `categoryId` matching nothing else still match via token/price/measurement signals so **"Product with no/orphan category"** degrades gracefully.

---

## 3. Algorithm 2: Market Basket Analysis (`AssociationRecommender`)

Used for **`FREQUENTLY_BOUGHT_TOGETHER`** and **`COMPLETE_YOUR_BASKET`**.

### Input Transaction Set (Strictly Per-Store)
Each transaction basket $B$ is the deduplicated set of `productId` values inside:
1. `Sale` (`storeId`, `status = 'COMPLETED'`, `saleDate >= now() - lookbackDays`) — Counter POS bills, **plus**
2. `OnlineOrder` (`storeId`, `orderStatus = 'DELIVERED'`, `saleId IS NULL`, `deliveredAt >= now() - lookbackDays`) — Standalone delivered online orders not yet linked to a `Sale` row.
   - *(Note: delivered online orders with `saleId IS NOT NULL` are already represented by their linked `Sale` row, preventing double-counting!)*
- Voided sales (`VOIDED`), cancelled/rejected online orders (`CANCELLED`/`REJECTED`), and single-item baskets (`|B| < 2` for pair counts, though still counted in total $N$ baskets) are handled accurately.

### Core Association Metrics
Let $N$ = total completed baskets in lookback window (`default: 90 days`):
- $\text{count}(A)$: baskets containing product $A$
- $\text{count}(A, B)$: baskets containing **both** $A$ and $B$
- **Support:** $\text{support}(A, B) = \frac{\text{count}(A, B)}{N}$
- **Confidence:** $\text{confidence}(A \to B) = \frac{\text{count}(A, B)}{\text{count}(A)}$
- **Lift:** $\text{lift}(A \to B) = \frac{\text{confidence}(A \to B)}{\text{count}(B) / N} = \frac{\text{count}(A, B) \cdot N}{\text{count}(A) \cdot \text{count}(B)}$

### Default Configurable Thresholds (Small-Kirana Friendly)
Because a single neighborhood kirana starts with modest volume (e.g. `50–500` orders/month), thresholds are tunable per tenant:

| Parameter | Default | Rationale |
| :--- | :---: | :--- |
| `lookbackDays` | `90` | Balances seasonal staples and recency |
| `minPairCount` | `2` (raise to `3+` when `N >= 100`) | Avoids one-off noise while working on modest stores |
| `minSupport` | `0.02` (`2%`) | Filters ultra-rare pairings |
| `minConfidence` | `0.15` (`15%`) | Meaningful conditional likelihood |
| `minLift` | `1.10` | Ensures genuine positive co-occurrence (not just universal staples) |
| `maxPairsPerSource` | `20` | Bounds `ProductCoPurchase` table growth |

### Composite Association Score

$$S_{\text{assoc}}(A \to B) = 0.45 \cdot \min\left(1, \frac{\text{lift} - 1}{3}\right) + 0.35 \cdot \text{confidence}(A \to B) + 0.20 \cdot \min\left(1, \frac{\text{pairCount}}{10}\right)$$

### Basket-Level Aggregation (`COMPLETE_YOUR_BASKET`)
Given active cart items $C = \{c_1, c_2, \dots, c_m\}$:
1. Exclude every $p \in C$ from candidates.
2. For each candidate $b \notin C$, aggregate matching rules from all $c_i \in C$:
   $$\text{BasketScore}(b) = \max_{c_i \in C} S_{\text{assoc}}(c_i \to b) + 0.15 \cdot \sum_{c_j \ne c^*} S_{\text{assoc}}(c_j \to b)$$
   *( rewards items that pair with **multiple** items already in the cart without blowing up the score!)*
3. Prefer complementary categories (`categoryId` not already heavily represented or merchant `COMPLEMENTARY` rule) over exact duplicate-type substitutes.

---

## 4. Algorithm 3: Store Popularity & Trending (`PopularityRecommender`)

Computed strictly per store (`storeId`) using completed transactions (never page views alone!).

### Configurable Time Windows
- **Best Sellers Window:** `30 days` (`bestSellerScore`)
- **Trending Window:** `7 days` vs previous `21-day` baseline (`trendingScore`)

### Metrics Computed per SKU
- `completedOrderCount`: distinct completed baskets (`Sale` + unlinked `OnlineOrder`) containing the SKU.
- `uniqueCustomerCount`: distinct online `customerAccountId` (or POS `customerId` prefixed `pos:` / anonymous walk-in bucket) buying the SKU.
- `totalUnitsSold`: base quantity normalized to sale units (`defaultSaleFactor`).
- `recent7dOrderCount`, `prior21dWeeklyAvg`: for trend velocity.
- `weightedRevenue`: net line revenue in window.

### Formulas (Min-Max Normalized ∈ `[0, 1]` within Store)

$$S_{\text{bestseller}}(p) = 0.40 \cdot \hat{\text{orders}}_{30d} + 0.30 \cdot \hat{\text{uniqueCustomers}}_{30d} + 0.20 \cdot \hat{\text{unitsSold}}_{30d} + 0.10 \cdot \hat{\text{revenue}}_{30d}$$

$$S_{\text{trending}}(p) = \text{sigmoid}\!\left(\frac{\text{orders}_{7d} - \text{avgWeekly}_{prior21d}}{\sqrt{\text{avgWeekly}_{prior21d} + 1}}\right) \cdot \mathbb{1}[\text{orders}_{7d} \ge 2]$$

*(Notice $\mathbb{1}[\text{orders}_{7d} \ge 2]$ guarantees a product with only 1 stray sale is **never** falsely labeled `"Trending"`!)*

- **Category Popularity Rank:** Dense rank within `(storeId, categoryId)` ordered by `S_bestseller`.
- **New Arrivals Boost:** Optional slot for active online-visible items created within the last `14 days` (capped at `<= 1` slot per 6-item carousel) with label `"New in Store"`.

---

## 5. Algorithm 4: Purchase & Behavior Personalization (`PersonalizedRecommender`)

### A. `BUY_AGAIN` (Authenticated `CustomerAccount` Only)
Uses completed `OnlineOrder` items (plus `SaleItem` linked via verified `CustomerStoreLink.udhaarCustomerId` **only** when `verifiedAt IS NOT NULL`!).

For each previously purchased product $p$:
- `purchaseCount` ($k$): distinct completed orders containing $p$.
- `daysSinceLast` ($\Delta t$): days since most recent purchase.
- `avgIntervalDays` ($\mu$): mean days between consecutive purchases (defaults to `14` days for staples / `30` days when $k = 1$).
- **Recency Decay:** $R(p) = \exp(-\Delta t / \lambda_{\text{recency}})$, default $\lambda_{\text{recency}} = 30$.
- **Replenishment Urgency (Kirana Cadence!):** Peaks when $\Delta t$ approaches or slightly exceeds $\mu$:
  $$U(p) = \exp\!\left(-\frac{(\Delta t - \mu)^2}{2 \cdot (0.5\mu + 5)^2}\right)$$
- **Frequency Score:** $F(p) = \min(1, \ln(1 + k) / \ln(10))$.

$$\text{BuyAgainScore}(p) = 0.45 \cdot U(p) + 0.30 \cdot F(p) + 0.25 \cdot R(p)$$

*(So if a shopper buys 1L milk every 3 days, 3 days later milk rises straight to the top of Buy Again!)*

### B. Behavioral Interest Profile (`CustomerRecommendationProfile`)
Aggregates time-decayed event weights into **category** and **brand** affinity maps + top recent SKUs (30-day window, exponential half-life `10 days`):

| Event Type | Default Weight $e_w$ |
| :--- | :---: |
| `PURCHASED` | `+5.0` |
| `ADDED_TO_CART` | `+3.0` |
| `RECOMMENDATION_CLICKED` | `+2.0` |
| `PRODUCT_VIEWED` | `+1.0` |
| `PRODUCT_SEARCHED` (matched SKU / token) | `+1.5` |
| `REMOVED_FROM_CART` | `-1.5` |

Decay factor: $w(t) = e_w \cdot 0.5^{\Delta\text{days} / 10}$.

For **guest shoppers**, the engine computes an ephemeral profile directly from the last `20` anonymous `ProductEvent` rows matching `(storeId, anonVisitorId)` + active guest cart items — **zero PII stored**.

---

## 6. Hybrid Ranking Service (`HybridRanker`)

Combines candidates **strictly inside the requested semantic type** (for `PERSONALIZED`, blends customer history + co-purchases + category affinity + popularity; never injects `SIMILAR` alternatives into `COMPLETE_YOUR_BASKET`).

### Default `PERSONALIZED` Fusion Weights

| Signal Source | Signed-In Weight | Guest (with history) | True Cold Guest |
| :--- | :---: | :---: | :---: |
| Purchase Affinity (`BUY_AGAIN` / past cats) | `0.35` | `0.00` | `0.00` |
| Co-Purchase Expansion (from cart/recent) | `0.25` | `0.30` | `0.00` |
| Content Similarity (to viewed/carted SKUs) | `0.20` | `0.35` | `0.00` |
| Store Popularity (`bestSellerScore`) | `0.20` | `0.35` | `1.00` |

### Post-Ranking Diversification & Business Rules (`RecommendationFilter`)
1. Remove ineligible SKUs (`!isActive`, `!onlineVisible`, `availableBaseQty <= 0`, discontinued, wrong tenant/store).
2. Remove excluded IDs (context SKU on PDP, active cart SKUs for `COMPLETE_YOUR_BASKET`, merchant `EXCLUDE` rules).
3. Apply merchant `PIN` items at the front (if in-stock and online-visible!).
4. Apply **diversity cap**: max `2` items from the same `categoryId` in broad homepage carousels (`POPULAR_IN_STORE`, `PERSONALIZED`) when other eligible categories exist.
5. Attach explainability metadata: `algorithm`, `reasonCode` (`"CO_PURCHASE"`, `"SIMILAR_CATEGORY"`, `"PAST_PURCHASE"`, `"BEST_SELLER"`, `"TRENDING"`, `"MERCHANT_PIN"`, `"COLD_START_POPULAR"`, etc.), and `fallbackUsed: boolean`.

---

## 7. Cold-Start Fallback Matrix

| Scenario | Primary Signal | Fallback Tier 1 | Fallback Tier 2 | Fallback Tier 3 |
| :--- | :--- | :--- | :--- | :--- |
| **New Tenant (0 sales, 0 orders)** | None | Merchant-configured `ProductRelation` / `PIN` | Content-based metadata similarity | Active in-stock items ordered by discount/recency (`"Store Picks"`) |
| **New Product (0 views, 0 sales)** | Content-based metadata (`SIMILAR`) | Merchant `COMPLEMENTARY` rule | Same/related category popular items | Store-wide best sellers |
| **PDP FBT (< `minPairCount` pairs)** | `ProductCoPurchase` | Merchant `COMPLEMENTARY` rule | **Different-category** store best sellers | None (hide section cleanly rather than showing fake FBT!) |
| **Cart Complete Your Basket (empty/sparse)** | Multi-item `ProductCoPurchase` | Merchant `COMPLEMENTARY` rules | Top store best sellers *not* in cart | Category cross-picks *not* in cart |
| **Anonymous Guest (0 events)** | None | Guest cart similarity / co-purchase | Store `POPULAR_IN_STORE` (`bestSellerScore`) | New/in-stock catalog items |
| **Returning Customer (new store)** | None | Cross-category content picks (never cross-tenant!) | Store `POPULAR_IN_STORE` | In-stock catalog items |
