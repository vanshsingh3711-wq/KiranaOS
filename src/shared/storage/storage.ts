import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { forbiddenError, notFoundError, validationError } from "@/shared/errors/domain-error";

export type StorageCategory = "branding" | "products" | "receipts" | "invoices" | "exports";

export type AllowedMimeType = "image/png" | "image/jpeg" | "image/webp" | "application/pdf";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASSET_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,64}$/i;
const TENANT_KEY_REGEX =
  /^tenants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/stores\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(branding|products|receipts|invoices|exports)\/([a-z0-9][a-z0-9._-]{1,80})$/i;

export const MAX_STORAGE_OBJECT_BYTES = 2 * 1024 * 1024; // 2 MB

const MIME_EXTENSION_MAP: Record<AllowedMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export interface StoragePutInput {
  tenantId: string;
  storeId: string;
  category: StorageCategory;
  data: Buffer;
  declaredMimeType?: string | null;
  allowedMimeTypes?: ReadonlyArray<AllowedMimeType>;
  maxBytes?: number;
  assetId?: string;
}

export interface StoragePutResult {
  key: string;
  mimeType: AllowedMimeType;
  extension: string;
  sizeBytes: number;
}

export interface StorageAdapter {
  putObject(input: StoragePutInput): Promise<StoragePutResult>;
  getObject(scope: { tenantId: string; storeId: string }, key: string): Promise<Buffer>;
  deleteObject(scope: { tenantId: string; storeId: string }, key: string): Promise<void>;
  exists(scope: { tenantId: string; storeId: string }, key: string): Promise<boolean>;
}

function containsUnsafePathTokens(raw: string): boolean {
  const lower = raw.toLowerCase();
  return (
    raw.includes("\0") ||
    raw.includes("..") ||
    raw.includes("\\") ||
    raw.startsWith("/") ||
    raw.includes("//") ||
    lower.includes("%2e") ||
    lower.includes("%2f") ||
    lower.includes("%5c")
  );
}

export function detectBinaryMimeType(buffer: Buffer): AllowedMimeType | null {
  if (buffer.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return "image/png";
    }
  }
  if (buffer.length >= 3) {
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return "image/jpeg";
    }
  }
  if (buffer.length >= 12) {
    // WebP: "RIFF" .... "WEBP"
    if (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return "image/webp";
    }
  }
  if (buffer.length >= 5) {
    // PDF: "%PDF-"
    if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
      return "application/pdf";
    }
  }
  return null;
}

export function validateBinaryAsset(params: {
  data: Buffer;
  declaredMimeType?: string | null;
  allowedMimeTypes?: ReadonlyArray<AllowedMimeType>;
  maxBytes?: number;
}): { mimeType: AllowedMimeType; extension: string; sizeBytes: number } {
  const maxBytes = params.maxBytes ?? MAX_STORAGE_OBJECT_BYTES;
  const allowed =
    params.allowedMimeTypes ?? (["image/png", "image/jpeg", "image/webp"] as const);

  if (!Buffer.isBuffer(params.data) || params.data.length === 0) {
    throw validationError("Uploaded file is empty");
  }
  if (params.data.length > maxBytes) {
    throw validationError(
      `File size (${params.data.length} bytes) exceeds maximum limit of ${maxBytes} bytes`,
    );
  }

  const detected = detectBinaryMimeType(params.data);
  if (!detected || !allowed.includes(detected)) {
    throw validationError(
      `Unsupported or unrecognized file format. Allowed types: ${allowed.join(", ")}`,
    );
  }

  if (params.declaredMimeType) {
    const normalizedDeclared = params.declaredMimeType.trim().toLowerCase().split(";")[0]?.trim();
    if (normalizedDeclared && normalizedDeclared !== detected) {
      throw validationError(
        `File content (${detected}) does not match declared MIME type (${normalizedDeclared})`,
      );
    }
  }

  return {
    mimeType: detected,
    extension: MIME_EXTENSION_MAP[detected],
    sizeBytes: params.data.length,
  };
}

export function buildTenantStorageKey(params: {
  tenantId: string;
  storeId: string;
  category: StorageCategory;
  extension: string;
  assetId?: string;
}): string {
  if (!UUID_REGEX.test(params.tenantId) || !UUID_REGEX.test(params.storeId)) {
    throw validationError("Valid tenantId and storeId UUIDs are required for storage keys");
  }
  const cleanExt = params.extension.trim().toLowerCase().replace(/^\./, "");
  if (!/^(png|jpg|webp|pdf)$/.test(cleanExt)) {
    throw validationError("Unsupported file extension");
  }
  const fileId = params.assetId ? params.assetId.trim() : randomUUID();
  if (!ASSET_ID_REGEX.test(fileId) || containsUnsafePathTokens(fileId)) {
    throw validationError("Invalid storage asset identifier");
  }
  return `tenants/${params.tenantId}/stores/${params.storeId}/${params.category}/${fileId}.${cleanExt}`;
}

export function assertTenantOwnedKey(
  key: string,
  scope: { tenantId: string; storeId: string },
): string {
  const trimmed = key.trim();
  if (!trimmed || containsUnsafePathTokens(trimmed)) {
    throw forbiddenError("Unsafe storage key rejected");
  }
  const match = TENANT_KEY_REGEX.exec(trimmed);
  if (!match) {
    throw forbiddenError("Malformed tenant storage key");
  }
  const keyTenantId = match[1]!;
  const keyStoreId = match[2]!;
  if (
    keyTenantId.toLowerCase() !== scope.tenantId.toLowerCase() ||
    keyStoreId.toLowerCase() !== scope.storeId.toLowerCase()
  ) {
    throw forbiddenError("Cross-tenant or cross-store storage access denied");
  }
  return trimmed;
}

export class LocalDiskStorageAdapter implements StorageAdapter {
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(
      rootDir ?? process.env.STORAGE_LOCAL_DIR ?? path.join(process.cwd(), "storage"),
    );
  }

  private resolveSafePath(scope: { tenantId: string; storeId: string }, key: string): string {
    const validKey = assertTenantOwnedKey(key, scope);
    const resolved = path.resolve(this.rootDir, validKey);
    if (!resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw forbiddenError("Resolved storage path escapes root boundary");
    }
    return resolved;
  }

  async putObject(input: StoragePutInput): Promise<StoragePutResult> {
    const validated = validateBinaryAsset({
      data: input.data,
      declaredMimeType: input.declaredMimeType,
      allowedMimeTypes: input.allowedMimeTypes,
      maxBytes: input.maxBytes,
    });
    const key = buildTenantStorageKey({
      tenantId: input.tenantId,
      storeId: input.storeId,
      category: input.category,
      extension: validated.extension,
      assetId: input.assetId,
    });
    const destPath = this.resolveSafePath(
      { tenantId: input.tenantId, storeId: input.storeId },
      key,
    );
    await mkdir(path.dirname(destPath), { recursive: true });
    await writeFile(destPath, input.data);
    return {
      key,
      mimeType: validated.mimeType,
      extension: validated.extension,
      sizeBytes: validated.sizeBytes,
    };
  }

  async getObject(scope: { tenantId: string; storeId: string }, key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(scope, key);
    try {
      return await readFile(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw notFoundError("Stored file not found");
      }
      throw err;
    }
  }

  async deleteObject(scope: { tenantId: string; storeId: string }, key: string): Promise<void> {
    const targetPath = this.resolveSafePath(scope, key);
    try {
      await unlink(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  async exists(scope: { tenantId: string; storeId: string }, key: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(scope, key);
    try {
      const info = await stat(targetPath);
      return info.isFile();
    } catch {
      return false;
    }
  }
}

export const storageAdapter = new LocalDiskStorageAdapter();
