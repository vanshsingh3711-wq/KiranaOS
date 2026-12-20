import { describe, expect, it } from "vitest";
import { FEATURE_KEYS, hasEntitlement, requireEntitlement } from "@/modules/auth/entitlements";

describe("Tenant Feature Entitlements (SAAS-005)", () => {
  it("grants and denies features based on active tenant entitlement list", () => {
    const coreCtx = { entitlements: [FEATURE_KEYS.MAX_STORES] };
    expect(hasEntitlement(coreCtx, FEATURE_KEYS.MAX_STORES)).toBe(true);
    expect(hasEntitlement(coreCtx, FEATURE_KEYS.ONLINE_STORE)).toBe(false);
    expect(() => requireEntitlement(coreCtx, FEATURE_KEYS.ONLINE_STORE)).toThrow(
      /does not include the "online_store" feature/,
    );

    const onlineCtx = {
      entitlements: [FEATURE_KEYS.MAX_STORES, FEATURE_KEYS.ONLINE_STORE],
    };
    expect(hasEntitlement(onlineCtx, FEATURE_KEYS.ONLINE_STORE)).toBe(true);
    expect(() => requireEntitlement(onlineCtx, FEATURE_KEYS.ONLINE_STORE)).not.toThrow();
  });
});
