#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: ./scripts/restore-db.sh <backup-file> [target-db-url]" >&2
  exit 1
fi

BACKUP_FILE="$1"
if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "ERROR: Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

if [[ -f ".env" ]]; then
  set -a
  source .env
  set +a
fi

TARGET_DB_URL="${2:-${DATABASE_URL:-}}"
if [[ -z "${TARGET_DB_URL}" ]]; then
  echo "ERROR: Target database URL not provided and DATABASE_URL is unset." >&2
  exit 1
fi

if [[ "${BACKUP_FILE}" == *.dump ]]; then
  if ! command -v pg_restore >/dev/null 2>&1; then
    echo "ERROR: pg_restore is required to restore .dump files." >&2
    exit 1
  fi
  if [[ -f "${BACKUP_FILE}.sha256" ]]; then
    sha256sum -c "${BACKUP_FILE}.sha256"
  fi
  echo "Restoring PostgreSQL dump -> target database..."
  pg_restore --clean --if-exists --no-owner --no-acl --dbname="${TARGET_DB_URL}" "${BACKUP_FILE}"
else
  echo "Restoring portable KiranaOS snapshot -> target database..."
  DATABASE_URL="${TARGET_DB_URL}" node scripts/portable-db-snapshot.mjs restore "${BACKUP_FILE}" "${TARGET_DB_URL}"
fi

echo "Restore complete."
