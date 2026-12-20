import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LocalDiskStorageAdapter,
  assertTenantOwnedKey,
  buildTenantStorageKey,
  validateBinaryAsset,
} from "@/shared/storage/storage";

const TENANT_A = randomUUID();
const STORE_A = randomUUID();
const TENANT_B = randomUUID();
const STORE_B = randomUUID();

// Minimal valid 1x1 PNG magic header + body
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

// Minimal JPEG header
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

// Minimal WebP RIFF....WEBP
const VALID_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

describe("Tenant Storage Adapter & Binary Validation (SAAS-005)", () => {
  let tempRoot: string;
  let adapter: LocalDiskStorageAdapter;

  beforeAll(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "kirana-storage-test-"));
    adapter = new LocalDiskStorageAdapter(tempRoot);
  });

  afterAll(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("constructs tenant/store scoped keys and detects magic bytes accurately", () => {
    const key = buildTenantStorageKey({
      tenantId: TENANT_A,
      storeId: STORE_A,
      category: "branding",
      extension: "png",
    });
    expect(key.startsWith(`tenants/${TENANT_A}/stores/${STORE_A}/branding/`)).toBe(true);
    expect(key.endsWith(".png")).toBe(true);

    expect(
      validateBinaryAsset({ data: VALID_PNG, declaredMimeType: "image/png" }).extension,
    ).toBe("png");
    expect(
      validateBinaryAsset({ data: VALID_JPEG, declaredMimeType: "image/jpeg" }).extension,
    ).toBe("jpg");
    expect(
      validateBinaryAsset({ data: VALID_WEBP, declaredMimeType: "image/webp" }).extension,
    ).toBe("webp");
  });

  it("rejects spoofed MIME types, HTML/SVG scripts, and oversized uploads", () => {
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    expect(() =>
      validateBinaryAsset({ data: svgPayload, declaredMimeType: "image/png" }),
    ).toThrow(/Unsupported or unrecognized file format/);

    expect(() =>
      validateBinaryAsset({ data: VALID_PNG, declaredMimeType: "image/jpeg" }),
    ).toThrow(/does not match declared MIME type/);

    const oversized = Buffer.concat([VALID_PNG, Buffer.alloc(2 * 1024 * 1024)]);
    expect(() =>
      validateBinaryAsset({ data: oversized, declaredMimeType: "image/png" }),
    ).toThrow(/exceeds maximum limit/);
  });

  it("blocks path traversal and cross-tenant/cross-store storage access", () => {
    const keyA = buildTenantStorageKey({
      tenantId: TENANT_A,
      storeId: STORE_A,
      category: "products",
      extension: "jpg",
      assetId: "prod-1",
    });

    expect(assertTenantOwnedKey(keyA, { tenantId: TENANT_A, storeId: STORE_A })).toBe(keyA);

    expect(() => assertTenantOwnedKey(keyA, { tenantId: TENANT_B, storeId: STORE_B })).toThrow(
      /Cross-tenant/,
    );
    expect(() => assertTenantOwnedKey(keyA, { tenantId: TENANT_A, storeId: STORE_B })).toThrow(
      /Cross-tenant/,
    );

    expect(() =>
      assertTenantOwnedKey(`tenants/${TENANT_A}/stores/${STORE_A}/products/../../etc/passwd`, {
        tenantId: TENANT_A,
        storeId: STORE_A,
      }),
    ).toThrow(/Unsafe storage key/);

    expect(() =>
      assertTenantOwnedKey(`tenants/${TENANT_A}/stores/${STORE_A}/products/%2e%2e/secret.png`, {
        tenantId: TENANT_A,
        storeId: STORE_A,
      }),
    ).toThrow(/Unsafe storage key/);
  });

  it("persists, reads, and isolates files per tenant on disk", async () => {
    const stored = await adapter.putObject({
      tenantId: TENANT_A,
      storeId: STORE_A,
      category: "branding",
      data: VALID_PNG,
      declaredMimeType: "image/png",
      assetId: "logo",
    });

    expect(await adapter.exists({ tenantId: TENANT_A, storeId: STORE_A }, stored.key)).toBe(true);
    const readBack = await adapter.getObject({ tenantId: TENANT_A, storeId: STORE_A }, stored.key);
    expect(readBack.equals(VALID_PNG)).toBe(true);

    // Tenant B cannot read or delete Tenant A object
    await expect(
      adapter.getObject({ tenantId: TENANT_B, storeId: STORE_B }, stored.key),
    ).rejects.toThrow(/Cross-tenant/);
    await expect(
      adapter.deleteObject({ tenantId: TENANT_B, storeId: STORE_B }, stored.key),
    ).rejects.toThrow(/Cross-tenant/);

    await adapter.deleteObject({ tenantId: TENANT_A, storeId: STORE_A }, stored.key);
    expect(await adapter.exists({ tenantId: TENANT_A, storeId: STORE_A }, stored.key)).toBe(false);
  });
});
