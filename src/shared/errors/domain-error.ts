export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD"
  | "CONCURRENT_MODIFICATION"
  | "REGISTER_ALREADY_OPEN"
  | "INSUFFICIENT_STOCK"
  | "CREDIT_LIMIT_EXCEEDED"
  | "RETURN_QTY_EXCEEDED"
  | "UNIT_LOCKED"
  | "DAY_REGISTER_CLOSED"
  | "NEGATIVE_BALANCE_NOT_ALLOWED"
  | "ALREADY_REVERSED"
  | "RATE_LIMITED"
  | "ONLINE_ORDERING_DISABLED"
  | "MIN_ORDER_NOT_MET"
  | "PINCODE_NOT_SERVICEABLE"
  | "APPROVAL_REQUIRED"
  | "INTERNAL_ERROR";

export class DomainError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(code: ErrorCode, message: string, statusCode: number, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function validationError(message: string, details?: unknown): DomainError {
  return new DomainError("VALIDATION_ERROR", message, 400, details);
}

export function unauthenticatedError(message = "Authentication required"): DomainError {
  return new DomainError("UNAUTHENTICATED", message, 401);
}

export function forbiddenError(message = "Insufficient permissions"): DomainError {
  return new DomainError("FORBIDDEN", message, 403);
}

export function notFoundError(message: string, details?: unknown): DomainError {
  return new DomainError("NOT_FOUND", message, 404, details);
}

export function conflictError(code: ErrorCode, message: string, details?: unknown): DomainError {
  return new DomainError(code, message, 409, details);
}

export function businessRuleError(
  code: ErrorCode,
  message: string,
  details?: unknown,
): DomainError {
  return new DomainError(code, message, 422, details);
}

export function rateLimitedError(message = "Too many attempts. Please wait."): DomainError {
  return new DomainError("RATE_LIMITED", message, 429);
}
