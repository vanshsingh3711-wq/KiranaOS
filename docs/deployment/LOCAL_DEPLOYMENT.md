# KiranaOS Local & Production Deployment Guide

KiranaOS runs as a self-contained modular Next.js + PostgreSQL application suited for local counter PCs, shop-floor Linux boxes, or private VPS installations—with zero runtime dependency on external SaaS APIs.

---

## 1. Prerequisites

- **Node.js:** v22 LTS or v24+
- **pnpm:** v10+ (`corepack enable`)
- **PostgreSQL:** PostgreSQL 15+ (native Linux `postgresql` service, managed Postgres, or `prisma dev` for local testing/evaluation) with `pg_trgm` extension available
- **Optional (recommended for automated dumps):** `postgresql-client` (`pg_dump`, `pg_restore`)

---

## 2. Environment Configuration

Copy `.env.example` to `.env` and fill in production values:

```bash
DATABASE_URL="postgresql://kirana:STRONG_PASSWORD@127.0.0.1:5432/kiranaos?schema=public"
DATABASE_URL_TEST="postgresql://kirana:STRONG_PASSWORD@127.0.0.1:5432/kiranaos_test?schema=public"
NEXT_PUBLIC_APP_NAME="KiranaOS"
NODE_ENV="production"
```

Security reminders:
- Never commit `.env` or backup `.dump` / `.gz` files to version control.
- Serve production behind HTTPS (Caddy or Nginx reverse proxy) when accessed across LAN tablets/phones so session cookies stay encrypted in transit.

---

## 3. Initial Build & Database Migration

```bash
pnpm install --frozen-lockfile
pnpm db:generate
npx prisma migrate deploy
pnpm build
```

Start the production server:

```bash
pnpm start
# Or bind specifically to port 3000 on LAN:
npx next start -H 0.0.0.0 -p 3000
```

Verify health endpoint:

```bash
curl -fsS http://127.0.0.1:3000/api/health
```

On first visit (`http://127.0.0.1:3000`), complete the **Initial Store Owner Setup** (`/setup`) to create your Business, Store Profile, GST registration mode, default Chart of Accounts, Units of Measure, and Owner login.

---

## 4. Backup, Restore & Integrity Verification

All financial records, stock movements, and audit logs live in PostgreSQL.

### Daily Automated Backup

```bash
./scripts/backup-db.sh
```

- Uses `pg_dump --format=custom` + SHA-256 checksum when `pg_dump` is installed, or produces a checksum-verified compressed snapshot (`.kirana-snapshot.json.gz`).
- Schedule via cron at 22:30 IST after shop day close:
  ```cron
  30 22 * * * cd /path/to/kirana_os && ./scripts/backup-db.sh /mnt/usb_backups/kiranaos-$(date +\%F).dump
  ```

### Verified Restore Drill (Isolated `_test` Database)

```bash
./scripts/verify-backup.sh
```

Restores cleanly to `DATABASE_URL_TEST` and executes the 7-point GL & Sub-Ledger Integrity Suite (`verifyIntegrity`).

### Full Restore to Primary Database

```bash
./scripts/restore-db.sh backups/kiranaos-20261218.dump "$DATABASE_URL"
```

---

## 5. Production Security Checklist

- `poweredByHeader: false` + hardened CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, and `Permissions-Policy` enabled in `next.config.ts`.
- `src/proxy.ts` and `assertSameOrigin` verify same-origin headers on state-changing `/api/v1/*` routes.
- Argon2id (`@node-rs/argon2`) password hashing + HTTP-only SHA-256 session tokens + atomic session revocation on staff deactivation or password reset.
- Redacting `pino` structured logs keep passwords, session cookies, and tokens out of logs.
