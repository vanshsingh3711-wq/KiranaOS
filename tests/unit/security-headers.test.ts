import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { getSecurityHeaders } from "@/lib/security-headers";
import { proxy } from "@/proxy";

describe("Phase 11 security headers and proxy origin guard", () => {
  it("defines required hardening HTTP response headers", () => {
    const headers = getSecurityHeaders();
    const map = new Map(headers.map((h) => [h.key.toLowerCase(), h.value]));

    expect(map.get("x-content-type-options")).toBe("nosniff");
    expect(map.get("x-frame-options")).toBe("DENY");
    expect(map.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(map.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(map.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(map.get("permissions-policy")).toContain("camera=(self)");
    expect(map.get("permissions-policy")).toContain("microphone=(self)");
    expect(map.get("permissions-policy")).toContain("geolocation=()");
  });

  it("blocks cross-origin state-changing API requests while allowing same-origin and GET requests", async () => {
    const crossOriginPost = new NextRequest("http://localhost:3000/api/v1/sales", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "https://evil.example.com",
      },
    });
    const blocked = proxy(crossOriginPost);
    expect(blocked.status).toBe(403);
    const blockedBody = await blocked.json();
    expect(blockedBody.error.code).toBe("FORBIDDEN");

    const sameOriginPost = new NextRequest("http://localhost:3000/api/v1/sales", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
      },
    });
    const allowed = proxy(sameOriginPost);
    expect(allowed.status).toBe(200);

    const crossOriginGet = new NextRequest("http://localhost:3000/api/v1/products", {
      method: "GET",
      headers: {
        host: "localhost:3000",
        origin: "https://external.example.com",
      },
    });
    expect(proxy(crossOriginGet).status).toBe(200);
  });
});
