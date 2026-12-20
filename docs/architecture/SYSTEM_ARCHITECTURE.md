# System Architecture: KiranaOS

**Architecture Style:** Modular Monolith (Single Deployable Next.js Application + PostgreSQL Database)  
**Target Deployment:** Local Counter Workstation / Shop Mini-Server (Docker Compose or Native Node.js + PostgreSQL 16+), LAN-accessible from counter browsers and Android tablets/phones.

---

## 1. High-Level Architecture

KiranaOS avoids distributed microservices, message brokers, and cloud runtime dependencies in its core so an independent kirana shop can run reliably even when internet connectivity drops. All business rules, authorization checks, inventory movements, and double-entry accounting postings execute inside a **single modular monolith** backed by **ACID PostgreSQL transactions**.

```mermaid
flowchart TB
    subgraph Clients["Shop Clients (LAN / Localhost)"]
        D["Counter Desktop / Laptop\n(Chrome/Edge + USB Barcode Wedge)"]
        M["Owner/Manager Mobile & Tablet\n(Android Chrome Responsive UI)"]
    end

    subgraph NextApp["KiranaOS Modular Monolith (Next.js App Router + TypeScript)"]
        UI["UI Layer\nReact Server/Client Components\nshadcn/ui + Tailwind + Recharts + i18n"]
        API["API & Action Boundary\nRoute Handlers (/api/v1/*)\nZod Validation + RBAC Guard + Idempotency"]

        subgraph Domain["Domain Service Modules (Pure TS + Prisma Tx)"]
            AuthMod["auth & staff"]
            StoreMod["store & sequences"]
            CatalogMod["catalog & units"]
            InvMod["inventory engine"]
            PurMod["purchases & suppliers"]
            PosMod["pos & sales returns"]
            CusMod["customers & udhaar"]
            ExpMod["expenses & cashbook"]
            AccMod["accounting & P&L"]
            RepMod["reports & csv export"]
            AuditMod["audit & logger"]
        end
    end

    subgraph DB["Persistence Layer"]
        PG[("PostgreSQL 16+\nTransactional Data, Ledgers, Sessions")]
        FS[("Local Storage / Backups\nProduct Images, Receipt Uploads, pg_dump")]
    end

    D --> UI
    M --> UI
    UI --> API
    API --> AuthMod
    API --> StoreMod
    API --> CatalogMod
    API --> InvMod
    API --> PurMod
    API --> PosMod
    API --> CusMod
    API --> ExpMod
    API --> AccMod
    API --> RepMod
    PosMod --> InvMod
    PosMod --> CusMod
    PosMod --> ExpMod
    PosMod --> AccMod
    PurMod --> InvMod
    PurMod --> ExpMod
    PurMod --> AccMod
    ExpMod --> AccMod
    InvMod --> AccMod
    Domain --> AuditMod
    Domain --> PG
    API --> FS
```

---

## 2. Frontend Architecture

### 2.1 Technology Stack
- **Next.js (App Router)** with TypeScript (`strict: true`).
- **Tailwind CSS + shadcn/ui + Lucide Icons** for accessible, keyboard-first counter UI.
- **Recharts** for dashboard and analytical charts (bound exclusively to live database queries).
- **Intl & Dictionary Localization (`en`, `hi`, `mr`)**: Lightweight typed message catalogs (`src/i18n/messages/{en,hi,mr}.json`) + `Intl.NumberFormat('en-IN')` currency formatting + `Asia/Kolkata` date/time display. Zero external translation APIs.

### 2.2 Rendering & State Strategy
- **Server Components by default** for initial data loading on Dashboard, Reports, Ledgers, and Settings (avoiding client waterfalls and preventing sensitive server secrets from reaching the browser).
- **Client Components (`'use client'`)** strictly where rich interactivity is required:
  - **POS Terminal (`/pos`)**: High-speed state machine managing active cart, barcode keyboard-wedge listener, unit conversion display, split-payment calculator, and `localStorage` draft backup so accidental browser refresh never wipes an active cart.
  - **Interactive Forms & Data Tables**: React state + Zod client pre-validation mirroring server schemas (note: server remains the sole source of truth).
- **Zero Business Math Authority in UI**: UI computes preview subtotals/change due for immediate cashier responsiveness, while the server recalculates every price, discount, GST component, WAC COGS, and split total authoritatively on commit.

---

## 3. Backend & Domain Module Boundaries

Every domain module lives under `src/modules/<module>/` with strict layering:
1. `schema.ts`: Zod validation schemas and DTO types.
2. `service.ts`: Core domain business logic accepting a Prisma transaction client (`tx`) when composed inside larger workflows.
3. `queries.ts`: Read-only query builders and report projections.
4. `errors.ts`: Typed domain error codes (e.g., `INSUFFICIENT_STOCK`, `CREDIT_LIMIT_EXCEEDED`, `UNIT_LOCKED`).

### Module Dependency Rules
- **No circular dependencies** between modules.
- **Core Infrastructure Modules** (`shared/db`, `shared/decimal`, `shared/errors`, `shared/idempotency`, `modules/audit`, `modules/store`, `modules/accounting`) sit at the foundation.
- **Operational Modules** (`pos`, `purchases`, `expenses`, `customers`) orchestrate cross-module DB transactions by invoking `inventory` and `accounting` services within a single `prisma.$transaction(async (tx) => ...)` boundary.
- **Reporting Module** (`reports`, `dashboard`) reads from ledgers and projections only—never mutates state.

---

## 4. Database & Transactional Architecture

### 4.1 Decimal & Precision Discipline
- All money values (`amount`, `price`, `tax`, `balance`) use PostgreSQL `DECIMAL(14, 2)` and `decimal.js` (`Prisma.Decimal`) with explicit `ROUND_HALF_UP`.
- Unit costs / Weighted Average Cost (WAC) and conversion factors use `DECIMAL(16, 6)` / `DECIMAL(14, 6)` so bulk-to-loose conversions (e.g., ₹2,250 per 50 kg bag = ₹0.045000/g) never suffer truncation distortion.
- Quantities use `DECIMAL(14, 3)` in the product's immutable base stock unit.

### 4.2 Concurrency & Locking
- **Inventory Contention:** Any transaction deducting stock (`SALE_OUT`, `PURCHASE_RETURN`, `ADJUSTMENT_OUT`, `DAMAGE_WRITE_OFF`, `EXPIRY_WRITE_OFF`) locks the target `InventoryBalance` row(s) in deterministic `productId` ascending order using `SELECT ... FOR UPDATE` inside `prisma.$transaction` to prevent negative stock race conditions and deadlocks.
- **Sequential Bill Numbers:** `SequenceCounter` rows per `(storeId, docType, fiscalYear)` increment atomically inside the active transaction, preventing gaps on failed transactions and duplicates under concurrent checkouts.
- **Idempotency:** Critical POST mutations check `IdempotencyRecord(storeId, idempotencyKey)` inside the DB transaction (or return stored response hash if an identical key + payload already succeeded; reject with `409 Conflict` if same key is reused with a different payload).

---

## 5. Authentication & Authorization

### 5.1 Authentication
- **Password Security:** Argon2id (`@node-rs/argon2` or `argon2`, memory-hard hashing) with per-user cryptographic salt. Minimum password policy enforced by Zod.
- **Session Management:** Opaque cryptographically random 256-bit session token stored hashed (`SHA-256`) in PostgreSQL `Session` table, sent to browser via `HttpOnly; Secure (when HTTPS); SameSite=Lax` cookie. Allows instant server-side session revocation when a staff member is disabled or leaves.
- **Rate Limiting:** In-memory sliding window + DB `LoginHistory` failure throttling per username + IP to mitigate brute-force login attempts.

### 5.2 Authorization (RBAC)
Every Route Handler and Server Action calls `requireAuth()` followed by `requirePermission(user, permission, storeId)`:

| Permission Key | OWNER | MANAGER | CASHIER | INVENTORY_MANAGER |
| :--- | :---: | :---: | :---: | :---: |
| `pos:sell` | Yes | Yes | Yes | No |
| `pos:discount_override` | Yes | Yes | Limited | No |
| `pos:void_sale` | Yes | Yes | No | No |
| `pos:sales_return` | Yes | Yes | No (or configurable) | No |
| `product:read` | Yes | Yes | Yes | Yes |
| `product:view_cost` | Yes | Yes | No | Yes |
| `product:write` | Yes | Yes | No | Yes |
| `inventory:adjust` | Yes | Yes | No | Yes |
| `inventory:approve_count` | Yes | Yes | No | No |
| `purchase:write` | Yes | Yes | No | Yes |
| `customer:read_write` | Yes | Yes | Yes | No |
| `customer:credit_override` | Yes | Yes | No | No |
| `supplier:read_write` | Yes | Yes | No | Yes |
| `supplier:pay` | Yes | Yes | No | No |
| `expense:write` | Yes | Yes | No | No |
| `cashbook:owner_equity` | Yes | No | No | No |
| `cashbook:close_day` | Yes | Yes | No | No |
| `finance:view_pnl` | Yes | Conditional | No | No |
| `staff:manage` | Yes | No | No | No |
| `audit:view` | Yes | Yes (read-only) | No | No |
| `store:settings` | Yes | No | No | No |

---

## 6. Data Flow: Atomic Sale & Accounting Posting

```mermaid
sequenceDiagram
    actor C as Cashier (Browser)
    participant API as POST /api/v1/sales
    participant Auth as Auth & RBAC Guard
    participant Idem as Idempotency Check
    participant POS as POS Service
    participant Inv as Inventory Engine
    participant Acc as Accounting Engine
    participant DB as PostgreSQL

    C->>API: Submit Cart + Payments + Idempotency-Key
    API->>Auth: Verify Session & pos:sell
    API->>DB: BEGIN TRANSACTION
    API->>Idem: Check (storeId, key)
    Idem-->>POS: Proceed (new key)
    POS->>Inv: Lock InventoryBalance (ORDER BY productId), Verify Qty >= Req, Allocate Batches
    Inv->>DB: Insert SALE_OUT StockMovements + Update InventoryBalance & Batches
    POS->>DB: Generate Invoice No, Insert Sale + SaleItems + SalePayments
    alt creditAmount > 0
        POS->>DB: Verify CreditLimit & Insert CustomerLedgerEntry (DEBIT)
    end
    POS->>DB: Insert CashbookEntries (Cash/UPI/Card)
    POS->>Acc: Post JournalEntry (Revenue, GST Payable, Cash/Bank/AR, COGS, Inventory Asset)
    Acc->>DB: Verify SUM(debit) == SUM(credit) & Insert JournalEntry + Lines
    POS->>DB: Save IdempotencyRecord (201 JSON snapshot)
    API->>DB: COMMIT TRANSACTION
    API-->>C: 201 Created (Sale + Receipt Data)
```

---

## 7. Error Handling, Logging & Security

### 7.1 Structured Error Handling
- All API routes wrap execution in a central `handleApiError(err, requestId)` mapper:
  - `ZodError` → `400 VALIDATION_ERROR` with field issues.
  - `DomainError` → mapped HTTP status (`400`/`403`/`404`/`409`/`422`) with localized error code (`INSUFFICIENT_STOCK`, `CREDIT_LIMIT_EXCEEDED`, `DAY_CLOSED`, `IDEMPOTENCY_CONFLICT`).
  - Unexpected errors → `500 INTERNAL_ERROR` with generic client message and full stack trace logged server-side only.

### 7.2 Logging & Observability
- Structured JSON logs (`pino`) writing to `stdout` (and optional rotating file in local production): `timestamp`, `level`, `requestId`, `userId`, `storeId`, `route`, `durationMs`, `errorCode`.
- **Credential Redaction:** Passwords, session tokens, cookies, and full financial payloads containing sensitive PII are scrubbed before logging.

### 7.3 Security Controls
- All SQL goes through parameterized Prisma queries (preventing SQL injection).
- File uploads (optional product images / expense receipts) validate MIME magic bytes, size limits (e.g., ≤ 2 MB), and store outside executable code paths with sanitized UUID filenames.
- Origin/Host header check on state-changing requests (`POST`/`PATCH`/`DELETE`) alongside `SameSite=Lax` cookies prevents CSRF.
- Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`) configured in `next.config.ts`.

---

## 8. Deployment, Backup & Offline Readiness

### 8.1 Local Shop Deployment Model
- **Primary Mode (Docker Compose):** Two containers (`kiranaos-app` + `kiranaos-db` Postgres 16) with persistent named volumes for `pgdata` and `uploads`, exposed over local shop LAN (`http://<shop-pc-ip>:3000`) or optional reverse proxy with local TLS.
- **Native Mode:** Node.js LTS + local PostgreSQL 16 service managed via `systemd` / PM2 for environments without Docker.

### 8.2 Backup & Recovery Strategy
- Automated daily `pg_dump --format=custom` script (`scripts/backup-db.sh`) writing timestamped backups to local backup directory + optional external USB drive / synced folder, plus `scripts/restore-db.sh` verified periodically on a scratch database.
- Retention: 7 daily + 4 weekly + 12 monthly snapshots recommended.

### 8.3 Offline & Unreliable Internet Design
- Because KiranaOS runs locally on the shop's counter hardware/LAN, **internet outage does NOT interrupt billing, stock lookup, Udhaar, or reporting**.
- Browser POS screen persists active/unfinished cart drafts in `localStorage` keyed by `(storeId, userId)` so browser restarts/accidental tab closures don't lose work.
- **Explicit Boundary:** Disconnected multi-device offline mutation synchronization (e.g., billing on a tablet away from shop Wi-Fi and merging later) is **not** part of MVP and is deferred to Phase 3 (`FM-070`) once conflict resolution for stock depletion and credit limits is built and tested.

---

## 9. Future Extension Architecture

The core domain is intentionally structured to support Phase 2–3 extensions cleanly without schema breakage:
- **Multi-Store (`Business` → `Store`):** Every transactional table already indexes `storeId`; adding a store switcher in `Session` + cross-store transfer documents requires zero table redesign.
- **Notification Adapters (`WhatsApp` / `SMS`):** `Customer` and `Sale` events can emit outbox records (`NotificationOutbox` table added in Phase 2) processed by an async worker without slowing counter checkout.
- **Hardware Bridges (Thermal ESC/POS, Weighing Scales):** POS frontend already isolates print output (`ReceiptPrintTemplate`) and quantity entry so a local WebUSB / WebSerial or localhost print helper plugs in cleanly.
- **AI/OCR Invoice Processing:** Extracts line items directly into the existing `PurchaseDraft` Zod contract so human review and the exact same validated `PurchaseService` commit path execute.
