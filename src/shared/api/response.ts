import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DomainError, type ErrorCode } from "@/shared/errors/domain-error";
import { logger } from "@/shared/logging/logger";

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessBody<T> {
  ok: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorBody {
  ok: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

export function apiSuccess<T>(
  data: T,
  options?: { status?: number; meta?: PaginationMeta; headers?: HeadersInit },
): NextResponse<ApiSuccessBody<T>> {
  const body: ApiSuccessBody<T> = {
    ok: true,
    data,
    ...(options?.meta ? { meta: options.meta } : {}),
  };
  return NextResponse.json(body, {
    status: options?.status ?? 200,
    headers: options?.headers,
  });
}

export function apiError(
  code: ErrorCode,
  message: string,
  status: number,
  requestId: string,
  details?: unknown,
): NextResponse<ApiErrorBody> {
  const body: ApiErrorBody = {
    ok: false,
    error: {
      code,
      message,
      requestId,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return NextResponse.json(body, { status });
}

export interface ErrorLogContext {
  requestId?: string;
  route?: string;
  userId?: string;
  storeId?: string;
}

export function handleApiError(
  err: unknown,
  context?: ErrorLogContext,
): NextResponse<ApiErrorBody> {
  const requestId = context?.requestId ?? `req_${randomUUID()}`;

  if (err instanceof ZodError) {
    return apiError("VALIDATION_ERROR", "Invalid request input", 400, requestId, err.issues);
  }

  if (err instanceof DomainError) {
    if (err.statusCode >= 500) {
      logger.error({ ...context, requestId, errorCode: err.code, err }, err.message);
    } else {
      logger.warn({ ...context, requestId, errorCode: err.code }, err.message);
    }
    return apiError(err.code, err.message, err.statusCode, requestId, err.details);
  }

  logger.error({ ...context, requestId, err }, "Unhandled server error");
  return apiError("INTERNAL_ERROR", "An unexpected server error occurred", 500, requestId);
}
