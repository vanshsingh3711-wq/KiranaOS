"use client";

import type { PosProductCatalogItem } from "@/components/pos/pos-counter";

export type OfflineSaleStatus = "PENDING_SYNC" | "CONFLICT" | "SYNCED";

export interface OfflineSalePayload {
  action: "COMPLETE";
  customerId: string | null;
  overrideCreditLimit: boolean;
  billDiscountAmount: string;
  items: Array<{
    productId: string;
    unitId: string;
    unitQty: string;
    unitPrice: string;
    lineDiscountAmount: string;
  }>;
  payments: Array<{
    paymentMethod: "CASH" | "UPI" | "CARD";
    amount: string;
    referenceNumber?: string | null;
  }>;
  creditAmount: string;
}

export interface OfflineQueuedSale {
  localId: string;
  idempotencyKey: string;
  createdAt: string;
  customerName: string | null;
  grandTotal: string;
  itemCount: number;
  payload: OfflineSalePayload;
  status: OfflineSaleStatus;
  attempts: number;
  conflictCode?: string | null;
  lastError?: string | null;
  serverSaleId?: string | null;
  serverInvoiceNumber?: string | null;
  syncedAt?: string | null;
}

const DB_NAME = "kiranaos_offline_v1";
const DB_VERSION = 1;
const STORE_SALES = "queued_sales";
const STORE_CATALOG = "catalog_snapshot";

// Fallback in-memory stores for non-browser unit testing environments
const memorySalesStore = new Map<string, OfflineQueuedSale>();
let memoryCatalogSnapshot: PosProductCatalogItem[] = [];

function hasIndexedDb(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SALES)) {
        const sales = db.createObjectStore(STORE_SALES, { keyPath: "localId" });
        sales.createIndex("createdAt", "createdAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CATALOG)) {
        db.createObjectStore(STORE_CATALOG, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request error"));
  });
}

export async function listOfflineSales(): Promise<OfflineQueuedSale[]> {
  if (!hasIndexedDb()) {
    return Array.from(memorySalesStore.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_SALES, "readonly");
    const rows = await idbReq(tx.objectStore(STORE_SALES).getAll() as IDBRequest<OfflineQueuedSale[]>);
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    db.close();
  }
}

export async function putOfflineSale(record: OfflineQueuedSale): Promise<void> {
  if (!hasIndexedDb()) {
    memorySalesStore.set(record.localId, record);
    return;
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_SALES, "readwrite");
    await idbReq(tx.objectStore(STORE_SALES).put(record));
  } finally {
    db.close();
  }
}

export async function removeOfflineSale(localId: string): Promise<void> {
  if (!hasIndexedDb()) {
    memorySalesStore.delete(localId);
    return;
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_SALES, "readwrite");
    await idbReq(tx.objectStore(STORE_SALES).delete(localId));
  } finally {
    db.close();
  }
}

export async function clearMemoryOfflineStoreForTests(): Promise<void> {
  memorySalesStore.clear();
  memoryCatalogSnapshot = [];
}

export async function enqueueOfflineSale(params: {
  idempotencyKey: string;
  customerName: string | null;
  grandTotal: string;
  payload: OfflineSalePayload;
}): Promise<OfflineQueuedSale> {
  const record: OfflineQueuedSale = {
    localId:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    idempotencyKey: params.idempotencyKey,
    createdAt: new Date().toISOString(),
    customerName: params.customerName,
    grandTotal: params.grandTotal,
    itemCount: params.payload.items.length,
    payload: params.payload,
    status: "PENDING_SYNC",
    attempts: 0,
    conflictCode: null,
    lastError: null,
    serverSaleId: null,
    serverInvoiceNumber: null,
    syncedAt: null,
  };
  await putOfflineSale(record);
  return record;
}

export async function saveCatalogSnapshot(items: PosProductCatalogItem[]): Promise<void> {
  if (!hasIndexedDb()) {
    memoryCatalogSnapshot = [...items];
    return;
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_CATALOG, "readwrite");
    const store = tx.objectStore(STORE_CATALOG);
    await idbReq(store.clear());
    for (const item of items) {
      store.put(item);
    }
  } finally {
    db.close();
  }
}

export async function loadCatalogSnapshot(): Promise<PosProductCatalogItem[]> {
  if (!hasIndexedDb()) {
    return [...memoryCatalogSnapshot];
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_CATALOG, "readonly");
    return await idbReq(
      tx.objectStore(STORE_CATALOG).getAll() as IDBRequest<PosProductCatalogItem[]>,
    );
  } finally {
    db.close();
  }
}

export interface SyncQueueSummary {
  syncedCount: number;
  conflictCount: number;
  pendingCount: number;
  records: OfflineQueuedSale[];
}

/**
 * Deterministically replays PENDING_SYNC bills in FIFO order using stored idempotency keys.
 * Server rejections (400/409/422) preserve the payload as CONFLICT with explicit error reason;
 * transient network / 5xx failures keep PENDING_SYNC for safe subsequent retry.
 */
export async function syncOfflineSalesQueue(
  fetchImpl: typeof fetch = fetch,
): Promise<SyncQueueSummary> {
  const all = await listOfflineSales();
  let syncedCount = 0;
  let conflictCount = 0;
  let pendingCount = 0;

  for (const item of all) {
    if (item.status === "SYNCED") continue;
    if (item.status === "CONFLICT") {
      conflictCount += 1;
      continue;
    }

    const nextAttempt = item.attempts + 1;
    try {
      const res = await fetchImpl("/api/v1/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": item.idempotencyKey,
        },
        body: JSON.stringify(item.payload),
      });

      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        data?: { id?: string; invoiceNumber?: string | null };
        error?: { code?: string; message?: string };
      } | null;

      if (res.ok && json?.ok && json.data?.id) {
        await putOfflineSale({
          ...item,
          status: "SYNCED",
          attempts: nextAttempt,
          conflictCode: null,
          lastError: null,
          serverSaleId: json.data.id,
          serverInvoiceNumber: json.data.invoiceNumber ?? null,
          syncedAt: new Date().toISOString(),
        });
        syncedCount += 1;
        continue;
      }

      // Deterministic business / validation conflict vs transient 5xx/429
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        await putOfflineSale({
          ...item,
          status: "CONFLICT",
          attempts: nextAttempt,
          conflictCode: json?.error?.code ?? `HTTP_${res.status}`,
          lastError: json?.error?.message ?? `Server rejected bill (HTTP ${res.status})`,
        });
        conflictCount += 1;
        continue;
      }

      await putOfflineSale({
        ...item,
        status: "PENDING_SYNC",
        attempts: nextAttempt,
        lastError: json?.error?.message ?? `Temporary server error (${res.status})`,
      });
      pendingCount += 1;
    } catch (err) {
      await putOfflineSale({
        ...item,
        status: "PENDING_SYNC",
        attempts: nextAttempt,
        lastError: err instanceof Error ? err.message : "Network unreachable",
      });
      pendingCount += 1;
    }
  }

  const updated = await listOfflineSales();
  return {
    syncedCount,
    conflictCount,
    pendingCount,
    records: updated,
  };
}
