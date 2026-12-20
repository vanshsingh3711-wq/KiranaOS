import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EnvWebhookOtpProvider,
  MockDevOtpProvider,
  generateNumericOtp,
  getOtpProvider,
  hashOtpCode,
  shouldExposeDevOtpPreview,
  verifyOtpHash,
} from "@/modules/online-store/otp-provider";

describe("OTP Provider Abstraction (SAAS-009)", () => {
  const origOtpUrl = process.env.OTP_PROVIDER_URL;
  const origOtpToken = process.env.OTP_PROVIDER_TOKEN;
  const origPreview = process.env.ENABLE_DEV_OTP_PREVIEW;

  afterEach(() => {
    vi.restoreAllMocks();
    if (origOtpUrl === undefined) delete process.env.OTP_PROVIDER_URL;
    else process.env.OTP_PROVIDER_URL = origOtpUrl;
    if (origOtpToken === undefined) delete process.env.OTP_PROVIDER_TOKEN;
    else process.env.OTP_PROVIDER_TOKEN = origOtpToken;
    if (origPreview === undefined) delete process.env.ENABLE_DEV_OTP_PREVIEW;
    else process.env.ENABLE_DEV_OTP_PREVIEW = origPreview;
  });

  it("generates 6-digit OTPs and verifies HMAC hashes using timingSafeEqual", () => {
    const otp = generateNumericOtp();
    expect(otp).toMatch(/^\d{6}$/);

    const hash = hashOtpCode("919876543210", otp);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyOtpHash("919876543210", otp, hash)).toBe(true);
    expect(verifyOtpHash("919876543210", "000000", hash)).toBe(false);
    expect(verifyOtpHash("919999999999", otp, hash)).toBe(false);
  });

  it("defaults to MockDevOtpProvider when OTP_PROVIDER_URL is unset", async () => {
    delete process.env.OTP_PROVIDER_URL;
    const provider = getOtpProvider();
    expect(provider).toBeInstanceOf(MockDevOtpProvider);
    expect(provider.name).toBe("mock_dev");

    const res = await provider.sendOtp({
      phone: "919876543210",
      code: "123456",
      expiresMinutes: 5,
      storeName: "Ganesh Mart",
    });
    expect(res).toEqual({ provider: "mock_dev", delivered: true });
    expect(shouldExposeDevOtpPreview()).toBe(true);
  });

  it("selects EnvWebhookOtpProvider when OTP_PROVIDER_URL is set and posts expected payload", async () => {
    process.env.OTP_PROVIDER_URL = "https://sms.example.test/send";
    process.env.OTP_PROVIDER_TOKEN = "secret-bearer-token";
    process.env.ENABLE_DEV_OTP_PREVIEW = "false";

    expect(shouldExposeDevOtpPreview()).toBe(false);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ messageId: "msg_123" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = getOtpProvider();
    expect(provider).toBeInstanceOf(EnvWebhookOtpProvider);

    const res = await provider.sendOtp({
      phone: "919876543210",
      code: "654321",
      expiresMinutes: 5,
      storeName: "Laxmi Store",
    });

    expect(res).toEqual({
      provider: "env_webhook",
      delivered: true,
      externalId: "msg_123",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe("https://sms.example.test/send");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer secret-bearer-token",
    );
    expect(JSON.parse(init.body as string)).toMatchObject({
      to: "919876543210",
      otpCode: "654321",
      expiresMinutes: 5,
    });
  });
});
