#!/usr/bin/env bash
set -euo pipefail

if [[ -f ".env" ]]; then
  set -a
  source .env
  set +a
fi

TEST_DB_URL="${1:-${DATABASE_URL_TEST:-}}"
if [[ -z "${TEST_DB_URL}" || "${TEST_DB_URL}" != *"_test"* ]]; then
  echo "ERROR: verify-backup requires an isolated test DB URL containing '_test'." >&2
  exit 1
fi

BACKUP_FILE="${2:-}"
if [[ -z "${BACKUP_FILE}" ]]; then
  TMP_FILE="$(mktemp -u /tmp/kiranaos-verify-XXXXXX.kirana-snapshot.json.gz)"
  cleanup() { rm -f "${TMP_FILE}"; }
  trap cleanup EXIT
  echo "Step 1: Backing up primary DATABASE_URL -> ${TMP_FILE}"
  ./scripts/backup-db.sh "${TMP_FILE}" "${DATABASE_URL}"
  BACKUP_FILE="${TMP_FILE}"
fi

echo "Step 2: Restoring backup cleanly into isolated test database..."
./scripts/restore-db.sh "${BACKUP_FILE}" "${TEST_DB_URL}"

echo "Step 3: Verifying restored Trial Balance & schema integrity on isolated test database..."
DATABASE_URL="${TEST_DB_URL}" node -e '
const { PrismaClient } = require("@prisma/client");
(async () => {
  const prisma = new PrismaClient();
  const stores = await prisma.store.findMany({ select: { id: true, name: true } });
  for (const s of stores) {
    const agg = await prisma.journalLine.aggregate({
      where: { journalEntry: { storeId: s.id } },
      _sum: { debitAmount: true, creditAmount: true },
    });
    const deb = Number(agg._sum.debitAmount ?? 0).toFixed(2);
    const cred = Number(agg._sum.creditAmount ?? 0).toFixed(2);
    console.log(JSON.stringify({ store: s.name, totalDebit: deb, totalCredit: cred, balanced: deb === cred }));
    if (deb !== cred) {
      throw new Error("Trial balance mismatch after restore: " + deb + " != " + cred);
    }
  }
  await prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
'
echo "Backup + Restore + Integrity verification PASSED!"
