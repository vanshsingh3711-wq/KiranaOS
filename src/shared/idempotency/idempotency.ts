import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { DbTransactionClient } from "@/shared/db/prisma";
import { conflictError, validationError } from "@/shared/errors/domain-error";

const DEFAULT_TTL_HOURS = 24 * 7;

function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function hashRequestPayload(payload: unknown): string {
  const canonical = JSON.stringify(canonicalize(payload));
  return createHash("sha256").update(canonical).digest("hex");
}

export function requireIdempotencyKey(headerValue: string | null): string {
  const trimmed = headerValue?.trim();
  if (!trimmed || trimmed.length < 8 || trimmed.length > 128) {
    throw validationError("Valid Idempotency-Key header (8-128 chars) is required");
  }
  return trimmed;
}

export interface IdempotencyParams<T> {
  storeId: string;
  key: string;
  endpoint: string;
  payload: unknown;
  statusCode?: number;
  ttlHours?: number;
  execute: () => Promise<T>;
}

export interface IdempotencyResult<T> {
  data: T;
  statusCode: number;
  replayed: boolean;
}

export async function withIdempotency<T>(
  tx: DbTransactionClient,
  params: IdempotencyParams<T>,
): Promise<IdempotencyResult<T>> {
  const requestHash = hashRequestPayload(params.payload);

  const existing = await tx.idempotencyRecord.findUnique({
    where: {
      storeId_key_endpoint: {
        storeId: params.storeId,
        key: params.key,
        endpoint: params.endpoint,
      },
    },
  });

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw conflictError(
        "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD",
        "Idempotency-Key was already used with a different request payload",
      );
    }
    return {
      data: existing.responseJson as T,
      statusCode: existing.statusCode,
      replayed: true,
    };
  }

  const data = await params.execute();
  const statusCode = params.statusCode ?? 201;
  const ttlHours = params.ttlHours ?? DEFAULT_TTL_HOURS;
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

  await tx.idempotencyRecord.create({
    data: {
      storeId: params.storeId,
      key: params.key,
      endpoint: params.endpoint,
      requestHash,
      statusCode,
      responseJson: data as Prisma.InputJsonValue,
      expiresAt,
    },
  });

  return {
    data,
    statusCode,
    replayed: false,
  };
}
