import { NextResponse, type NextRequest } from "next/server";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Defense-in-depth proxy enforcing same-origin verification on all state-changing
 * /api/v1/* and /api/public/* routes before route handlers execute.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (
    (path.startsWith("/api/v1/") || path.startsWith("/api/public/")) &&
    MUTATING_METHODS.has(request.method.toUpperCase())
  ) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host) {
          return NextResponse.json(
            {
              ok: false,
              error: {
                code: "FORBIDDEN",
                message: "Cross-origin state-changing request blocked",
              },
            },
            { status: 403 },
          );
        }
      } catch {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "FORBIDDEN",
              message: "Invalid request origin header",
            },
          },
          { status: 403 },
        );
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/v1/:path*", "/api/public/:path*"],
};
