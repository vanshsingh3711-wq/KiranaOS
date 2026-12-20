#!/usr/bin/env bash
set -euo pipefail

if [[ -f ".env" ]]; then
  set -a
  source .env
  set +a
fi

DB_URL="${2:-${DATABASE_URL:-}}"
if [[ -z "${DB_URL}" ]]; then
  echo "ERROR: DATABASE_URL is not set." >&2
  exit 1
fi

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p backups

if command -v pg_dump >/dev/null 2>&1; then
  OUT_FILE="${1:-backups/kiranaos-${TIMESTAMP}.dump}"
  echo "Creating PostgreSQL custom-format backup via pg_dump -> ${OUT_FILE}"
  pg_dump --format=custom --no-owner --no-acl "${DB_URL}" --file="${OUT_FILE}"
  sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
  echo "Backup complete: ${OUT_FILE}"
else
  OUT_FILE="${1:-backups/kiranaos-${TIMESTAMP}.kirana-snapshot.json.gz}"
  echo "pg_dump not found; creating checksum-verified portable snapshot -> ${OUT_FILE}"
  DATABASE_URL="${DB_URL}" node scripts/portable-db-snapshot.mjs backup "${OUT_FILE}" "${DB_URL}"
fi
