import { describe, expect, it } from "vitest";
import { onboardTenantSchema } from "@/modules/onboarding/onboarding.service";
import {
  parseServiceablePincodes,
  storefrontSettingsSchema,
} from "@/modules/store/storefront-settings.service";

describe("Phase 3 Storefront Settings & Onboarding Validation (SAAS-006, SAAS-007)", () => {
  it("parses and deduplicates valid 6-digit Indian pincodes while flagging invalid entries", () => {
    const res = parseServiceablePincodes("411001, 411004\n411001 ; 400001 012345 9999");
    expect(res.pincodes).toEqual(["411001", "411004", "400001"]);
    expect(res.invalid).toEqual(["012345", "9999"]);
  });

  it("rejects reserved slugs, invalid pincodes, and unsafe toggle combinations", () => {
    expect(() =>
      storefrontSettingsSchema.parse({
        slug: "login",
        storefrontEnabled: true,
        onlineOrderingEnabled: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        minOrderAmount: "100",
        deliveryFee: "20",
        freeDeliveryAbove: "500",
        serviceablePincodes: "411001",
        estimatedPrepMins: 30,
      }),
    ).toThrow(/reserved/i);

    expect(() =>
      storefrontSettingsSchema.parse({
        slug: "shree-ganesh-mart",
        storefrontEnabled: true,
        onlineOrderingEnabled: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        minOrderAmount: "100",
        deliveryFee: "20",
        freeDeliveryAbove: "500",
        serviceablePincodes: "411001, badpin",
        estimatedPrepMins: 30,
      }),
    ).toThrow(/Invalid 6-digit Indian pincode/);

    expect(() =>
      storefrontSettingsSchema.parse({
        slug: "shree-ganesh-mart",
        storefrontEnabled: false,
        onlineOrderingEnabled: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        minOrderAmount: "0",
        deliveryFee: "0",
        freeDeliveryAbove: null,
        serviceablePincodes: [],
        estimatedPrepMins: 30,
      }),
    ).toThrow(/Turn on Public Storefront/);

    expect(() =>
      storefrontSettingsSchema.parse({
        slug: "shree-ganesh-mart",
        storefrontEnabled: true,
        onlineOrderingEnabled: true,
        deliveryEnabled: false,
        pickupEnabled: false,
        minOrderAmount: "0",
        deliveryFee: "0",
        freeDeliveryAbove: null,
        serviceablePincodes: [],
        estimatedPrepMins: 30,
      }),
    ).toThrow(/Delivery or Store Pickup/);

    const valid = storefrontSettingsSchema.parse({
      slug: "shree-ganesh-mart",
      storefrontEnabled: true,
      onlineOrderingEnabled: true,
      deliveryEnabled: true,
      pickupEnabled: true,
      minOrderAmount: "150",
      deliveryFee: "25",
      freeDeliveryAbove: "500",
      serviceablePincodes: "411001, 411004, 411001",
      estimatedPrepMins: 25,
      themeAccentColor: "#16B8A6",
    });
    expect(valid.serviceablePincodes).toEqual(["411001", "411004"]);
  });

  it("validates onboarding payloads cleanly", () => {
    expect(() =>
      onboardTenantSchema.parse({
        businessName: "Asha Kirana",
        storeName: "Asha Store",
        storeSlug: "onboarding",
        ownerName: "Asha",
        username: "owner",
        password: "Password@123",
      }),
    ).toThrow(/reserved/i);

    const parsed = onboardTenantSchema.parse({
      businessName: "Asha Kirana Enterprises",
      storeName: "Asha Kirana",
      planCode: "CORE_ONLINE",
      ownerName: "Asha Devi",
      username: "owner",
      password: "Password@123",
    });
    expect(parsed.planCode).toBe("CORE_ONLINE");
  });
});
