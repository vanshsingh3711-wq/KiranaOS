# KiranaOS Online Store — Product Requirements Document (PRD)

## 1. Product Vision

Give every KiranaOS-subscribed shopkeeper their own instant, mobile-first online grocery storefront (`/store/[slug]`) powered directly by their existing KiranaOS product catalog, unit conversions, prices, and live inventory—with incoming orders flowing straight into their existing Merchant Dashboard without managing separate stock or accounting tools.

---

## 2. Customer & Merchant Personas

| Persona | Profile | Primary Goals |
| :--- | :--- | :--- |
| **Neighborhood Homemaker (Priya)** | Orders daily milk, staples, dal, oil, snacks from her trusted local kirana on Android Chrome | Fast search/repeat order, loose weights (`500g`, `1kg`), doorstep delivery or quick counter pickup, pay COD/UPI at delivery |
| **Working Professional (Arjun)** | Places quick evening order on mobile while commuting | Pick up packed bag on the way home without waiting, check real-time order status (`Ready for Pickup`), clear itemized bill |
| **Kirana Shopkeeper / Owner (Ramesh)** | Runs counter POS + receives neighborhood WhatsApp/phone orders | Stop taking error-prone text/voice lists manually; accept orders cleanly, adjust actual weighed dal/rice weight before packing, keep stock and P&L accurate |
| **Store Staff / Packer (Sunil)** | Packs bags and hands over pickup/delivery orders | View packed checklist, confirm weights/substitutions, mark Ready for Pickup / Dispatched |

---

## 3. Storefront Workflows

1. **Discovery & Storefront Entry:** Customer opens `/store/[slug]` (shared via shop WhatsApp status, QR standee, or passbook). Storefront displays shop branding, open/closed hours, delivery/pickup availability, min order value, and delivery fee rules.
2. **Browse, Search & Add to Cart:** Customer browses categories or searches by English/Hinglish/Hindi/Marathi aliases (`arhar dal`, `chini`, `fortune oil`). Selects packaged units (`1 pkt`, `500 ml`) OR loose-weight presets (`250 g`, `500 g`, `750 g`, `1 kg`, custom qty via `ProductUnit`).
3. **Authentication & Address Selection:** Guest can browse & build cart; at checkout, customer signs in via **Mobile + OTP** (`OtpProvider` abstraction), selects or saves a delivery address (with pincode eligibility check) or chooses **Store Pickup**.
4. **Checkout & Stock Reservation:** Server validates live stock (`onHandQty - reservedQty`), recalculates prices/GST/delivery fee using `pricing.ts`, creates `OnlineOrder` in `PENDING` state, and creates `InventoryReservation` records (default 30 min expiry).
5. **Merchant Fulfillment & Accounting Integration:** Merchant accepts, packs (recording actual weighed quantities or approved substitutions if needed), dispatches/marks ready, and marks Delivered / Picked Up + collects payment -> triggers KiranaOS `createSale` once-and-only-once, releasing reservation inside the same DB transaction.
6. **Repeat Purchase & Tracking:** Customer views live order status and taps **Reorder** on any past order to add available items back to cart in one tap.

---

## 4. Functional Requirements

### Store Configuration (Merchant)
- **OS-CFG-001:** Configure unique storefront URL slug (`/store/[slug]`), store name, logo, banner, description, address, phone, opening hours, and accent branding.
- **OS-CFG-002:** Independently toggle `storefrontEnabled`, `onlineOrderingEnabled`, `deliveryEnabled`, `pickupEnabled`.
- **OS-CFG-003:** Configure `minOrderAmount`, `deliveryFee`, `freeDeliveryAbove`, `estimatedPrepMins`, and `serviceablePincodes`.
- **OS-CFG-004:** Gate storefront and merchant Online Orders screens behind the tenant's `online_store` entitlement.

### Customer Authentication & Privacy
- **OS-AUTH-001:** Mobile OTP login (`POST /api/public/store/[slug]/auth/otp/request` & `/verify`) using pluggable `OtpProvider`.
- **OS-AUTH-002:** Saved customer profile (`fullName`) and multiple delivery addresses (`CustomerAddress`).
- **OS-AUTH-003:** Strict isolation from merchant Udhaar Khata: online OTP login does NOT expose or auto-merge merchant Udhaar balances. Explicit verified linking remains optional/merchant-confirmed.

### Catalogue, Loose Weights & Cart
- **OS-CAT-001:** Reuse merchant `Product` & `Category` where `isActive = true` and `onlineVisible = true`. Support optional `onlineDescription`, `maxOrderQty`, and `onlinePriceOverride`.
- **OS-CAT-002:** Support both packaged units and loose weight/volume presets (`250g`, `500g`, `750g`, `1kg`, custom) using `ProductUnit` conversions.
- **OS-CAT-003:** Single-store cart isolation (one cart belongs strictly to one `(tenantId, storeId)` storefront).
- **OS-CAT-004:** Checkout always recalculates prices, taxes, delivery charges, and live availability server-side.

### Orders, Fulfillment & Payments
- **OS-ORD-001:** Explicit `OnlineOrderStatus` (`PENDING`, `ACCEPTED`, `REJECTED`, `PREPARING`, `READY_FOR_PICKUP`, `DISPATCHED`, `DELIVERED`, `CANCELLED`) and independent `OnlinePaymentStatus` (`UNPAID`, `PENDING`, `PAID`, `FAILED`, `REFUND_PENDING`, `PARTIALLY_REFUNDED`, `REFUNDED`).
- **OS-ORD-002:** Transactional stock reservation at checkout with TTL expiration and single stock deduction (`createSale`) on fulfillment.
- **OS-ORD-003:** Weight adjustment & substitution workflow requiring customer approval whenever adjusted total increases above authorized amount.
- **OS-ORD-004:** MVP payment modes prioritize **Cash on Delivery (COD)** and **Pay at Store** (cash/UPI at counter/doorstep). Online gateway (Razorpay/Cashfree) payments are post-MVP until merchant sub-merchant KYC/settlement is implemented, and payment completion must verify webhook signatures.

### Notifications & Tracking
- **OS-NTF-001:** Reuse KiranaOS WhatsApp dispatcher (when configured) for order placed, accepted, ready for pickup, out for delivery, and delivered updates.

---

## 5. MVP vs Future Scope

- **MVP (Phases 1–9):** Single-store per tenant, `/store/[slug]` PWA, mobile OTP auth, packaged + loose products, COD & Pay-at-Store, stock reservations, Merchant Online Orders queue, weight-adjustment & substitution approval, pickup + store-managed pincode delivery, P&L / POS / inventory reconciliation.
- **Future Scope:** Custom storefront domains, online payment gateway with merchant split-settlements & automated refunds, delivery rider mobile app & live GPS tracking, promotional coupon engine, scheduled recurring grocery subscriptions.
