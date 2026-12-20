import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { logger } from "@/shared/logging/logger";

export interface OtpSendRequest {
  phone: string;
  code: string;
  expiresMinutes: number;
  storeName: string;
}

export interface OtpSendResult {
  provider: string;
  delivered: boolean;
  externalId?: string;
}

export interface OtpProvider {
  readonly name: string;
  sendOtp(req: OtpSendRequest): Promise<OtpSendResult>;
}

function getOtpPepper(): string {
  return (
    process.env.OTP_PEPPER ||
    process.env.SESSION_SECRET ||
    "kiranaos-dev-otp-pepper-change-in-prod"
  );
}

export function generateNumericOtp(): string {
  return String(randomInt(100000, 1000000));
}

export function hashOtpCode(phone: string, code: string): string {
  return createHmac("sha256", getOtpPepper())
    .update(`${phone.trim()}:${code.trim()}`)
    .digest("hex");
}

export function verifyOtpHash(phone: string, code: string, expectedHash: string): boolean {
  const actualHash = hashOtpCode(phone, code);
  const a = Buffer.from(actualHash, "utf8");
  const b = Buffer.from(expectedHash, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class MockDevOtpProvider implements OtpProvider {
  readonly name = "mock_dev";

  async sendOtp(req: OtpSendRequest): Promise<OtpSendResult> {
    logger.info(
      { phoneEnding: req.phone.slice(-4), storeName: req.storeName, provider: this.name },
      "Generated storefront login OTP via MockDevOtpProvider",
    );
    return {
      provider: this.name,
      delivered: true,
    };
  }
}

export class EnvWebhookOtpProvider implements OtpProvider {
  readonly name = "env_webhook";
  private readonly endpointUrl: string;
  private readonly bearerToken?: string;

  constructor(endpointUrl: string, bearerToken?: string) {
    this.endpointUrl = endpointUrl;
    this.bearerToken = bearerToken;
  }

  async sendOtp(req: OtpSendRequest): Promise<OtpSendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.bearerToken ? { Authorization: `Bearer ${this.bearerToken}` } : {}),
        },
        body: JSON.stringify({
          to: req.phone,
          message: `Your ${req.storeName} verification code is ${req.code}. Valid for ${req.expiresMinutes} minutes.`,
          otpCode: req.code,
          expiresMinutes: req.expiresMinutes,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn({ status: res.status }, "OTP webhook returned non-2xx status");
        return { provider: this.name, delivered: false };
      }
      const data = (await res.json().catch(() => null)) as { id?: string; messageId?: string } | null;
      return {
        provider: this.name,
        delivered: true,
        externalId: data?.id ?? data?.messageId,
      };
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : "OTP webhook failed" },
        "EnvWebhookOtpProvider request error",
      );
      return { provider: this.name, delivered: false };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function getOtpProvider(): OtpProvider {
  const configuredUrl = process.env.OTP_PROVIDER_URL?.trim();
  if (configuredUrl) {
    return new EnvWebhookOtpProvider(configuredUrl, process.env.OTP_PROVIDER_TOKEN?.trim());
  }
  return new MockDevOtpProvider();
}

export function shouldExposeDevOtpPreview(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ENABLE_DEV_OTP_PREVIEW !== "false";
}
