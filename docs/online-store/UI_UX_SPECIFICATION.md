# KiranaOS Online Store — Customer UI/UX Specification

## 1. Design Language & Mobile-First Principles

- **Visual System:** Consistent with KiranaOS **60:30:10 palette** (`#F4F7FA` Cool White canvas, `#172B4D` Midnight Blue headers/headings, `#16B8A6` Electric Teal primary CTAs + store-configurable accent override where branding is enabled).
- **Mobile-First PWA:** Designed cleanly at `360px–430px` phone width with `min-h-[44px]` touch targets, `touch-action: manipulation`, single-hand thumb-reach sticky bottom cart bar, and zero horizontal overflow. Scales cleanly to desktop (`max-w-6xl` grid).
- **Localization & Currency:** English, Hindi, Marathi interface labels with Indian Rupee (`₹`) formatting (`en-IN`).

---

## 2. Storefront Route Hierarchy

| Route | Purpose | Auth Required |
| :--- | :--- | :--- |
| `/store/[slug]` | Storefront Home: shop banner, open status, search bar, categories, featured/offers & product grid | Public |
| `/store/[slug]/search` | Instant keyword/alias product search + category filter | Public |
| `/store/[slug]/products/[productId]` | Product detail: pack/loose weight selector (`250g/500g/750g/1kg`), stock badge, description | Public |
| `/store/[slug]/cart` | Shopping cart review, qty steppers, weight changes, min-order & delivery fee preview | Public (guest token or customer session) |
| `/store/[slug]/checkout` | Fulfillment choice (Delivery vs Pickup), address picker/form, COD / Pay-at-Store, Place Order | Customer OTP Auth |
| `/store/[slug]/orders` | Customer order history & one-tap **Reorder** | Customer OTP Auth |
| `/store/[slug]/orders/[orderId]` | Live order status tracker, weight/substitution approval prompt, itemized summary | Customer OTP Auth |
| `/store/[slug]/account` | Customer profile, saved delivery addresses, language switch, sign out | Customer OTP Auth |

---

## 3. Screen-by-Screen Specifications

### 3.1 Store Header & Banner (`/store/[slug]`)
- Compact sticky top header: Store logo/initial, Store Name, **Open / Closed** badge (`green` / `amber`), Search icon, Cart icon with live badge, Account/Orders icon.
- Sub-banner strip: Delivery status pill (`Delivery ₹X · Free above ₹Y` or `Store Pickup Available`), Minimum order note, Store address/phone tap-to-call.
- If `storefrontEnabled === false` or tenant suspended -> clean unavailable page (`Shop Storefront Unavailable`).
- If `onlineOrderingEnabled === false` or outside store hours -> allow browsing with clear `"Store is currently not accepting online orders"` banner and disabled Checkout CTA.

### 3.2 Category Navigation & Product Cards
- Horizontal scrollable category chips (`All`, `Atta, Rice & Dal`, `Oil & Ghee`, `Dairy & Bread`, `Snacks`, etc.) pinned neatly under search bar.
- Product card (2-column grid on mobile, 4-column on desktop):
  - Product image (clean SVG/placeholder fallback when `imageUrl` is null), Veg/Stock badge (`In Stock` / `Low Stock` / `Out of Stock`).
  - Product Name, Brand, MRP strikethrough (when sellingPrice < MRP), Selling Price (`₹66 / L` or `₹140 / kg`).
  - **Packaged items:** `+ Add` button -> turns into `- [qty] +` inline stepper.
  - **Loose-weight items (`isLoose` / weight-volume units):** Opens compact bottom sheet / inline pills (**`250 g`**, **`500 g`**, **`750 g`**, **`1 kg`**, or Custom qty) showing exact price (`₹35.00` for `250 g` @ `₹140/kg`) before tapping **Add to Cart**.

### 3.3 Sticky Bottom Cart Bar & Cart Screen (`/cart`)
- Whenever cart count > 0 on mobile/desktop browse screens, render a crisp sticky `#172B4D` bar above bottom safe-area: `{N} item(s) · ₹{Subtotal}` -> **View Cart →**.
- `/cart` screen displays:
  - Item rows with unit/weight badge, unit price, `+`/`-`/remove buttons, line total, and server availability warning if stock dropped.
  - Optional order notes (`"Leave at gate"`, `"Pack wheat finely"`).
  - Order summary card: Item Total, Discount/Savings, Delivery Fee (`Free` badge if above threshold), Tax note (GST included/extra), **Payable Total**.
  - Minimum order validation progress bar (`Add ₹45 more for minimum order ₹200`).

### 3.4 Checkout & Address Management (`/checkout`)
- If not signed in -> inline **Mobile OTP Verification** drawer (`+91` 10-digit input -> 6-digit OTP -> immediately returns to checkout without losing cart!).
- **Step 1 — Delivery or Store Pickup:**
  - `Home Delivery` card (with pincode check against `serviceablePincodes` & estimated delivery time) OR `Store Pickup` card (shows shop address + estimated prep mins).
- **Step 2 — Address Book (for Delivery):**
  - Radio cards of saved addresses (`Home`, `Shop`, etc.) + **+ Add New Address** modal (`Line 1`, `Landmark`, `City`, `Pincode` with immediate serviceability validation).
- **Step 3 — Payment Method:**
  - `Cash on Delivery (COD)` / `UPI or Cash at Doorstep` / `Pay at Store Pickup` (future online payment card gated by configuration).
- **Primary CTA:** **Place Order · ₹{Total}** (disables on submit with `Idempotency-Key` to prevent double orders).

### 3.5 Live Order Tracking, Approval & Reorder (`/orders/[orderId]` & `/orders`)
- Stepper timeline (`Order Placed` -> `Accepted` -> `Packing` -> `Ready / Out for Delivery` -> `Delivered`).
- **Pending Approval Card (when `requiresCustomerApproval === true`):** Highlighted banner showing exact item weight change or substitution (`Toor Dal 1 kg -> 1.05 kg, +₹7.00`) with **Approve New Total** / **Cancel Item** buttons.
- **Cancel Order** button when status is `PENDING` or `ACCEPTED`.
- **Reorder** button on `/orders` copies available items from any past order into active store cart with live prices & stock check.

---

## 4. Merchant Dashboard Extensions (Inside Existing KiranaOS AppShell)

- **New Sidebar Link:** **Online Orders** (`/orders`, gated by `online_store` entitlement) with unread `PENDING` badge.
- **Merchant `/orders` Screen:** Tabbed queue (`New (Pending)`, `Packing`, `Ready / Dispatched`, `Completed / Cancelled`), slide-over order detail with Accept/Reject, Loose-Weight Actual Grams entry, Substitution picker, Assign Delivery Note, Mark Ready/Dispatched/Delivered, Record COD/Pickup Payment, and Print Packing Slip / Invoice.
- **Store Settings Extension (`/settings` -> Storefront Tab):** Store slug, Branding (Logo/Banner upload), Delivery/Pickup toggles, Min Order, Delivery Fee, Serviceable Pincodes, Opening Hours.
