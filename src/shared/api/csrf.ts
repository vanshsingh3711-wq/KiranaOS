import { forbiddenError } from "@/shared/errors/domain-error";

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    return;
  }

  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) {
    return;
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw forbiddenError("Invalid request origin");
  }

  if (originHost !== host) {
    throw forbiddenError("Cross-origin request blocked");
  }
}

export function getClientMeta(request: Request): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const forwarded = request.headers.get("x-forwarded-for");
  const firstIp = forwarded?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  return {
    ipAddress: firstIp || realIp || null,
    userAgent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
  };
}
