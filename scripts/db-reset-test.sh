#!/usr/bin/env bash
set -euo pipefail

# Safely reset ONLY the isolated test database (never dev or production).
if [[ -z "${DATABASE_URL_TEST:-}" ]]; then
  echo "ERROR: DATABASE_URL_TEST is not set." >&2
  exit 1
fi

if [[ "${DATABASE_URL_TEST}" != *"_test"* ]]; then
  echo "ERROR: Refusing to reset database whose URL does not contain '_test'." >&2
  exit 1
fi

echo "Applying clean Prisma migrations to isolated test database..."
DATABASE_URL="${DATABASE_URL_TEST}" npx prisma migrate reset --force --skip-seed
