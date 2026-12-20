import { afterEach, describe, expect, it } from "vitest";
import { formatAutoWhatsAppSuffix } from "@/modules/whatsapp/auto-toast";
import {
  buildWhatsAppDispatchPayload,
  getWhatsAppConfigStatus,
} from "@/modules/whatsapp/whatsapp.service";

const ENV_KEYS = [
  "WHATSAPP_API_URL",
  "WHATSAPP_API_TOKEN",
  "WHATSAPP_API_PROVIDER",
  "WHATSAPP_META_TEMPLATE_LANGUAGE",
  "WHATSAPP_META_TEMPLATE_BILL",
  "WHATSAPP_META_TEMPLATE_PAYMENT",
  "WHATSAPP_META_TEMPLATE_REMINDER",
  "WHATSAPP_META_TEMPLATE_PASSBOOK",
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    const prev = savedEnv[key];
    if (prev === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = prev;
    }
  }
});

describe("WhatsApp provider config & payload formatting", () => {
  it("detects link_only, webhook, and Meta Cloud API modes from env", () => {
    delete process.env.WHATSAPP_API_URL;
    delete process.env.WHATSAPP_API_TOKEN;
    delete process.env.WHATSAPP_API_PROVIDER;
    expect(getWhatsAppConfigStatus()).toMatchObject({
      configured: false,
      mode: "link_only",
    });

    process.env.WHATSAPP_API_URL = "https://relay.example.com/wa";
    process.env.WHATSAPP_API_TOKEN = "secret-token";
    expect(getWhatsAppConfigStatus()).toMatchObject({
      configured: true,
      mode: "webhook",
    });

    process.env.WHATSAPP_API_URL = "https://graph.facebook.com/v21.0/123456789/messages";
    expect(getWhatsAppConfigStatus()).toMatchObject({
      configured: true,
      mode: "meta",
    });
  });

  it("builds webhook payload, Meta utility template payload, and Meta text fallback", () => {
    const webhookPayload = buildWhatsAppDispatchPayload({
      mode: "webhook",
      recipientPhone: "919876543210",
      messageType: "BILL_SHARE",
      messageBody: "Bill total ₹250.00",
    });
    expect(webhookPayload).toEqual({
      to: "919876543210",
      type: "BILL_SHARE",
      text: "Bill total ₹250.00",
    });

    const metaTemplatePayload = buildWhatsAppDispatchPayload({
      mode: "meta",
      recipientPhone: "919876543210",
      messageType: "BILL_SHARE",
      messageBody: "Bill total ₹250.00",
      templateName: "bill_receipt",
      templateLanguage: "en_IN",
      templateParams: ["Mahesh", "Shree Ganesh Kirana", "INV-01", "₹250.00"],
    });
    expect(metaTemplatePayload).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: {
        name: "bill_receipt",
        language: { code: "en_IN" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Mahesh" },
              { type: "text", text: "Shree Ganesh Kirana" },
              { type: "text", text: "INV-01" },
              { type: "text", text: "₹250.00" },
            ],
          },
        ],
      },
    });

    const metaTextPayload = buildWhatsAppDispatchPayload({
      mode: "meta",
      recipientPhone: "919876543210",
      messageType: "BILL_SHARE",
      messageBody: "Hello customer",
      templateName: null,
    });
    expect(metaTextPayload).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "text",
      text: {
        preview_url: false,
        body: "Hello customer",
      },
    });
  });

  it("formats UI auto-send toast suffixes cleanly", () => {
    expect(formatAutoWhatsAppSuffix(null)).toBe("");
    expect(formatAutoWhatsAppSuffix({ triggered: false })).toBe("");
    expect(formatAutoWhatsAppSuffix({ triggered: true, status: "SENT_API" })).toContain(
      "sent automatically",
    );
    expect(formatAutoWhatsAppSuffix({ triggered: true, status: "FAILED" })).toContain(
      "retry in Settings",
    );
    expect(formatAutoWhatsAppSuffix({ triggered: true, status: "QUEUED_LINK" })).toContain(
      "queued in Outbox",
    );
  });
});
