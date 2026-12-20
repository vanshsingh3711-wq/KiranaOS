import { z } from "zod";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { getCustomerById } from "@/modules/customers/customer.queries";
import { prisma } from "@/shared/db/prisma";
import { withTenantTx } from "@/shared/db/tenant-tx";
import { formatFixedMoney } from "@/shared/decimal/money";
import { conflictError, notFoundError, validationError } from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { logger } from "@/shared/logging/logger";
import type { Prisma, WhatsAppChannelType } from "@prisma/client";

export const createWhatsAppOutboxSchema = z
  .object({
    messageType: z.enum(["BILL_SHARE", "UDHAAR_REMINDER", "PAYMENT_RECEIPT", "PASSBOOK_LINK"]),
    saleId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    paymentId: z.string().uuid().optional(),
    recipientPhone: z.string().trim().max(32).optional(),
    customMessage: z.string().trim().max(1500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.messageType === "BILL_SHARE" && !val.saleId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["saleId"],
        message: "saleId is required for BILL_SHARE",
      });
    }
    if (
      (val.messageType === "UDHAAR_REMINDER" || val.messageType === "PASSBOOK_LINK") &&
      !val.customerId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["customerId"],
        message: `customerId is required for ${val.messageType}`,
      });
    }
    if (val.messageType === "PAYMENT_RECEIPT" && !val.paymentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentId"],
        message: "paymentId is required for PAYMENT_RECEIPT",
      });
    }
  });

export type CreateWhatsAppOutboxInput = z.infer<typeof createWhatsAppOutboxSchema>;

/**
 * Normalizes an Indian mobile number to international E.164 digits without `+`
 * (e.g. "98765 43210", "+91-9876543210", "09876543210" -> "919876543210").
 */
export function normalizeIndianPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  throw validationError("Enter a valid 10-digit Indian mobile number or international phone number");
}

export function buildWaMeUrl(phone: string, text: string): string {
  const normalized = normalizeIndianPhone(phone);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

export function buildBillShareText(params: {
  storeName: string;
  invoiceNumber: string | null;
  saleDate: Date | string;
  customerName?: string | null;
  grandTotal: string;
  paidAmount: string;
  creditAmount: string;
  passbookUrl?: string | null;
  items: Array<{ productName: string; unitQty: string; unitSymbol: string; lineTotal: string }>;
}): string {
  const dateStr = new Date(params.saleDate).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const lines = [
    `*${params.storeName}*`,
    `Bill: ${params.invoiceNumber || "Cash Memo"} (${dateStr})`,
  ];
  if (params.customerName) {
    lines.push(`Customer: ${params.customerName}`);
  }
  lines.push("---");
  const shown = params.items.slice(0, 8);
  for (const it of shown) {
    lines.push(`• ${it.productName} (${it.unitQty} ${it.unitSymbol}) — ₹${it.lineTotal}`);
  }
  if (params.items.length > shown.length) {
    lines.push(`...and ${params.items.length - shown.length} more item(s)`);
  }
  lines.push("---");
  lines.push(`*Total: ₹${params.grandTotal}*`);
  lines.push(`Paid: ₹${params.paidAmount}`);
  if (Number(params.creditAmount) > 0) {
    lines.push(`Udhaar Added: ₹${params.creditAmount}`);
  }
  if (params.passbookUrl) {
    lines.push(`Full itemized bill & Khata: ${params.passbookUrl}`);
  }
  lines.push("Thank you for shopping with us!");
  return lines.join("\n");
}

export function buildPaymentReceiptText(params: {
  storeName: string;
  customerName: string;
  receiptNumber: string;
  amount: string;
  paymentMethod: string;
  remainingBalance: string;
  receivedDate: Date | string;
  passbookUrl?: string | null;
}): string {
  const dateStr = new Date(params.receivedDate).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const lines = [
    `*${params.storeName}* — Payment Receipt`,
    `Customer: ${params.customerName}`,
    `Receipt: ${params.receiptNumber} (${dateStr})`,
    `Paid: *₹${params.amount}* via ${params.paymentMethod}`,
    `Remaining Udhaar Balance: *₹${params.remainingBalance}*`,
  ];
  if (params.passbookUrl) {
    lines.push(`View updated Khata & bills: ${params.passbookUrl}`);
  }
  lines.push("Thank you!");
  return lines.join("\n");
}

export function buildPassbookInviteText(params: {
  storeName: string;
  customerName: string;
  currentBalance: string;
  passbookUrl: string;
}): string {
  const bal = Number(params.currentBalance);
  return [
    `Namaste ${params.customerName} ji,`,
    `*${params.storeName}* digital Khata & bill history link:`,
    params.passbookUrl,
    bal > 0
      ? `Current Udhaar balance: *₹${params.currentBalance}*. Tap the link anytime to see itemized bills & payments.`
      : `Your Khata is currently settled (₹0.00). Tap the link anytime to view your itemized bills.`,
  ].join("\n");
}

export type WhatsAppProviderMode = "meta" | "webhook" | "link_only";

export interface WhatsAppConfigStatus {
  configured: boolean;
  mode: WhatsAppProviderMode;
  templateLanguage: string;
  templateNames: {
    BILL_SHARE: string | null;
    PAYMENT_RECEIPT: string | null;
    UDHAAR_REMINDER: string | null;
    PASSBOOK_LINK: string | null;
    ORDER_UPDATE: string | null;
  };
}

/**
 * Reads runtime WhatsApp provider configuration from environment variables
 * without exposing secrets to UI clients.
 */
export function getWhatsAppConfigStatus(): WhatsAppConfigStatus {
  const apiUrl = process.env.WHATSAPP_API_URL?.trim() || "";
  const apiToken = process.env.WHATSAPP_API_TOKEN?.trim() || "";
  const configured = Boolean(apiUrl && apiToken);

  const rawProvider = process.env.WHATSAPP_API_PROVIDER?.trim().toLowerCase();
  const isMeta =
    rawProvider === "meta" ||
    (!rawProvider && apiUrl.toLowerCase().includes("graph.facebook.com"));

  const mode: WhatsAppProviderMode = !configured ? "link_only" : isMeta ? "meta" : "webhook";

  return {
    configured,
    mode,
    templateLanguage: process.env.WHATSAPP_META_TEMPLATE_LANGUAGE?.trim() || "en",
    templateNames: {
      BILL_SHARE: process.env.WHATSAPP_META_TEMPLATE_BILL?.trim() || null,
      PAYMENT_RECEIPT: process.env.WHATSAPP_META_TEMPLATE_PAYMENT?.trim() || null,
      UDHAAR_REMINDER: process.env.WHATSAPP_META_TEMPLATE_REMINDER?.trim() || null,
      PASSBOOK_LINK: process.env.WHATSAPP_META_TEMPLATE_PASSBOOK?.trim() || null,
      ORDER_UPDATE: process.env.WHATSAPP_META_TEMPLATE_ORDER?.trim() || null,
    },
  };
}

/**
 * Builds the outbound HTTP JSON payload for either Official Meta WhatsApp Cloud API
 * (approved Utility template when configured, or 24h session text) or a generic BSP webhook.
 */
export function buildWhatsAppDispatchPayload(params: {
  mode: Exclude<WhatsAppProviderMode, "link_only">;
  recipientPhone: string;
  messageType: WhatsAppChannelType;
  messageBody: string;
  templateLanguage?: string;
  templateName?: string | null;
  templateParams?: string[];
}): Record<string, unknown> {
  if (params.mode === "meta") {
    const templateName = params.templateName?.trim();
    const cleanedParams = (params.templateParams ?? [])
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    if (templateName && cleanedParams.length > 0) {
      return {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: params.recipientPhone,
        type: "template",
        template: {
          name: templateName,
          language: { code: params.templateLanguage || "en" },
          components: [
            {
              type: "body",
              parameters: cleanedParams.map((text) => ({
                type: "text",
                text: text.slice(0, 1024),
              })),
            },
          ],
        },
      };
    }

    return {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.recipientPhone,
      type: "text",
      text: {
        preview_url: false,
        body: params.messageBody,
      },
    };
  }

  return {
    to: params.recipientPhone,
    type: params.messageType,
    text: params.messageBody,
  };
}

async function tryWebhookDispatch(params: {
  recipientPhone: string;
  messageBody: string;
  messageType: WhatsAppChannelType;
  templateParams?: string[];
}): Promise<{ dispatched: boolean; externalMessageId?: string; errorMessage?: string }> {
  const apiUrl = process.env.WHATSAPP_API_URL?.trim();
  const apiToken = process.env.WHATSAPP_API_TOKEN?.trim();
  const status = getWhatsAppConfigStatus();
  if (!apiUrl || !apiToken || status.mode === "link_only") {
    return { dispatched: false };
  }

  const payload = buildWhatsAppDispatchPayload({
    mode: status.mode,
    recipientPhone: params.recipientPhone,
    messageType: params.messageType,
    messageBody: params.messageBody,
    templateLanguage: status.templateLanguage,
    templateName: status.templateNames[params.messageType],
    templateParams: params.templateParams,
  });

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      messageId?: string;
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
      message?: string;
    };

    if (!res.ok) {
      const apiErr = json.error?.message || json.message;
      const detail = apiErr ? `${res.status}: ${apiErr}` : `Webhook HTTP ${res.status}`;
      return {
        dispatched: false,
        errorMessage: detail.slice(0, 300),
      };
    }

    return {
      dispatched: true,
      externalMessageId:
        json.messages?.[0]?.id ?? json.id ?? json.messageId ?? `wa-${Date.now()}`,
    };
  } catch (err) {
    return {
      dispatched: false,
      errorMessage: err instanceof Error ? err.message : "Webhook delivery failed",
    };
  }
}

function buildPassbookUrlFromBase(
  baseUrl: string | undefined,
  token: string | null | undefined,
  enabled: boolean,
): string | null {
  if (!token || !enabled) return null;
  const prefix = (baseUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
  return prefix ? `${prefix}/khata/${token}` : `/khata/${token}`;
}

const OUTBOX_INCLUDE = {
  createdBy: { select: { fullName: true } },
  customer: { select: { id: true, name: true } },
  sale: { select: { id: true, invoiceNumber: true } },
} as const;

type OutboxWithRelations = Prisma.WhatsAppOutboxGetPayload<{
  include: typeof OUTBOX_INCLUDE;
}>;

export interface WhatsAppOutboxDto {
  id: string;
  messageType: WhatsAppChannelType;
  recipientPhone: string;
  messageBody: string;
  waMeUrl: string;
  status: "QUEUED_LINK" | "SENT_API" | "FAILED";
  externalMessageId: string | null;
  errorMessage: string | null;
  customer: { id: string; name: string } | null;
  sale: { id: string; invoiceNumber: string | null } | null;
  createdByName: string;
  createdAt: string;
}

function mapOutboxDto(entry: OutboxWithRelations): WhatsAppOutboxDto {
  return {
    id: entry.id,
    messageType: entry.messageType,
    recipientPhone: entry.recipientPhone,
    messageBody: entry.messageBody,
    waMeUrl: entry.waMeUrl,
    status: entry.status,
    externalMessageId: entry.externalMessageId,
    errorMessage: entry.errorMessage,
    customer: entry.customer,
    sale: entry.sale,
    createdByName: entry.createdBy.fullName,
    createdAt: entry.createdAt.toISOString(),
  };
}

export async function createWhatsAppOutboxEntry(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  baseUrl?: string;
  input: CreateWhatsAppOutboxInput;
}) {
  const { storeId, actorUserId, idempotencyKey, baseUrl, input } = params;

  // Avoid firing a duplicate external API call when idempotency key already completed
  const existingIdempotency = await prisma.idempotencyRecord.findUnique({
    where: {
      storeId_key_endpoint: {
        storeId,
        key: idempotencyKey,
        endpoint: "POST:/api/v1/whatsapp/outbox",
      },
    },
    select: { statusCode: true, responseJson: true },
  });
  if (existingIdempotency) {
    return {
      data: existingIdempotency.responseJson as unknown as WhatsAppOutboxDto,
      statusCode: existingIdempotency.statusCode,
      replayed: true,
    };
  }

  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { id: true, name: true, timezone: true },
  });

  let customerId: string | null = null;
  let saleId: string | null = null;
  let paymentId: string | null = null;
  let phoneToUse = input.recipientPhone?.trim() || "";
  let messageBody = input.customMessage?.trim() || "";
  let templateParams: string[] = [];

  if (input.messageType === "BILL_SHARE") {
    const sale = await prisma.sale.findFirst({
      where: { id: input.saleId, storeId },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, passbookToken: true, passbookEnabled: true },
        },
        items: {
          select: {
            productNameSnapshot: true,
            unitQty: true,
            unitSymbolSnapshot: true,
            lineTotal: true,
          },
        },
      },
    });
    if (!sale) {
      throw notFoundError("Sale bill not found");
    }
    saleId = sale.id;
    customerId = sale.customer?.id ?? null;
    if (!phoneToUse) {
      phoneToUse = sale.customer?.phone?.trim() ?? "";
    }
    const passbookUrl = buildPassbookUrlFromBase(
      baseUrl,
      sale.customer?.passbookToken,
      Boolean(sale.customer?.passbookEnabled),
    );
    const grandTotalStr = formatFixedMoney(sale.grandTotal);
    const paidStr = formatFixedMoney(sale.paidAmount);
    const creditStr = formatFixedMoney(sale.creditAmount);
    templateParams = [
      sale.customer?.name || "Customer",
      store.name,
      sale.invoiceNumber || "Cash Memo",
      `₹${grandTotalStr}`,
      Number(creditStr) > 0
        ? `Paid ₹${paidStr}, Udhaar ₹${creditStr}`
        : `Paid ₹${paidStr}`,
      passbookUrl || "Thank you for shopping with us!",
    ];
    if (!messageBody) {
      messageBody = buildBillShareText({
        storeName: store.name,
        invoiceNumber: sale.invoiceNumber,
        saleDate: sale.saleDate,
        customerName: sale.customer?.name ?? null,
        grandTotal: grandTotalStr,
        paidAmount: paidStr,
        creditAmount: creditStr,
        passbookUrl,
        items: sale.items.map((it) => ({
          productName: it.productNameSnapshot,
          unitQty: String(it.unitQty),
          unitSymbol: it.unitSymbolSnapshot,
          lineTotal: formatFixedMoney(it.lineTotal),
        })),
      });
    }
  } else if (input.messageType === "PAYMENT_RECEIPT") {
    const payment = await prisma.customerPayment.findFirst({
      where: { id: input.paymentId, storeId },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            currentBalance: true,
            passbookToken: true,
            passbookEnabled: true,
          },
        },
      },
    });
    if (!payment) {
      throw notFoundError("Customer payment receipt not found");
    }
    paymentId = payment.id;
    customerId = payment.customer.id;
    if (!phoneToUse) {
      phoneToUse = payment.customer.phone?.trim() ?? "";
    }
    const passbookUrl = buildPassbookUrlFromBase(
      baseUrl,
      payment.customer.passbookToken,
      payment.customer.passbookEnabled,
    );
    const paidStr = formatFixedMoney(payment.amount);
    const balanceStr = formatFixedMoney(payment.customer.currentBalance);
    templateParams = [
      payment.customer.name,
      store.name,
      payment.receiptNumber,
      `₹${paidStr}`,
      `₹${balanceStr}`,
      passbookUrl || "Thank you!",
    ];
    if (!messageBody) {
      messageBody = buildPaymentReceiptText({
        storeName: store.name,
        customerName: payment.customer.name,
        receiptNumber: payment.receiptNumber,
        amount: paidStr,
        paymentMethod: payment.paymentMethod,
        remainingBalance: balanceStr,
        receivedDate: payment.receivedDate,
        passbookUrl,
      });
    }
  } else if (input.messageType === "PASSBOOK_LINK") {
    const customer = await getCustomerById(storeId, input.customerId!);
    customerId = customer.id;
    if (!phoneToUse) {
      phoneToUse = customer.phone?.trim() ?? "";
    }
    const passbookUrl = buildPassbookUrlFromBase(baseUrl, customer.passbookToken, true);
    const linkStr = passbookUrl || `/khata/${customer.passbookToken}`;
    templateParams = [customer.name, store.name, `₹${customer.currentBalance}`, linkStr];
    if (!messageBody) {
      messageBody = buildPassbookInviteText({
        storeName: store.name,
        customerName: customer.name,
        currentBalance: customer.currentBalance,
        passbookUrl: linkStr,
      });
    }
  } else {
    const customer = await getCustomerById(storeId, input.customerId!);
    customerId = customer.id;
    if (!phoneToUse) {
      phoneToUse = customer.phone?.trim() ?? "";
    }
    const passbookUrl = buildPassbookUrlFromBase(
      baseUrl,
      customer.passbookToken,
      customer.passbookEnabled,
    );
    templateParams = [
      customer.name,
      store.name,
      `₹${customer.currentBalance}`,
      passbookUrl || store.name,
    ];
    if (!messageBody) {
      messageBody = passbookUrl
        ? `${customer.reminderText}\nFull Khata & bills: ${passbookUrl}`
        : customer.reminderText;
    }
  }

  if (!phoneToUse) {
    throw validationError("Customer phone number is required to prepare a WhatsApp message");
  }

  const normalizedPhone = normalizeIndianPhone(phoneToUse);
  const waMeUrl = buildWaMeUrl(normalizedPhone, messageBody);

  // Check optional live API webhook outside transaction before inserting ledger status
  const webhook = await tryWebhookDispatch({
    recipientPhone: normalizedPhone,
    messageBody,
    messageType: input.messageType,
    templateParams,
  });

  const resolvedStatus = webhook.dispatched
    ? "SENT_API"
    : webhook.errorMessage
      ? "FAILED"
      : "QUEUED_LINK";

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/whatsapp/outbox",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const entry = await tx.whatsAppOutbox.create({
          data: {
            storeId,
            customerId,
            saleId,
            paymentId,
            recipientPhone: normalizedPhone,
            messageType: input.messageType,
            messageBody,
            waMeUrl,
            status: resolvedStatus,
            externalMessageId: webhook.externalMessageId ?? null,
            errorMessage: webhook.errorMessage ?? null,
            createdByUserId: actorUserId,
          },
          include: OUTBOX_INCLUDE,
        });
        return mapOutboxDto(entry);
      },
    });
  });
}

export async function retryWhatsAppOutboxEntry(params: {
  storeId: string;
  outboxId: string;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<WhatsAppOutboxDto> {
  const { storeId, outboxId, actorUserId, ipAddress } = params;

  const existing = await prisma.whatsAppOutbox.findFirst({
    where: { id: outboxId, storeId },
    include: {
      store: { select: { name: true } },
      customer: {
        select: { id: true, name: true, currentBalance: true, passbookToken: true, passbookEnabled: true },
      },
      sale: {
        select: { id: true, invoiceNumber: true, grandTotal: true, paidAmount: true, creditAmount: true },
      },
      payment: {
        select: { id: true, receiptNumber: true, amount: true },
      },
    },
  });

  if (!existing) {
    throw notFoundError("WhatsApp outbox entry not found");
  }
  if (existing.status === "SENT_API") {
    throw conflictError("CONFLICT", "This WhatsApp message was already delivered via API");
  }

  let templateParams: string[] = [
    existing.customer?.name || "Customer",
    existing.store.name,
    existing.messageBody.slice(0, 200),
  ];

  if (existing.messageType === "BILL_SHARE" && existing.sale) {
    const paidStr = formatFixedMoney(existing.sale.paidAmount);
    const creditStr = formatFixedMoney(existing.sale.creditAmount);
    templateParams = [
      existing.customer?.name || "Customer",
      existing.store.name,
      existing.sale.invoiceNumber || "Cash Memo",
      `₹${formatFixedMoney(existing.sale.grandTotal)}`,
      Number(creditStr) > 0 ? `Paid ₹${paidStr}, Udhaar ₹${creditStr}` : `Paid ₹${paidStr}`,
      existing.customer?.passbookToken && existing.customer.passbookEnabled
        ? `/khata/${existing.customer.passbookToken}`
        : "Thank you for shopping with us!",
    ];
  } else if (existing.messageType === "PAYMENT_RECEIPT" && existing.payment && existing.customer) {
    templateParams = [
      existing.customer.name,
      existing.store.name,
      existing.payment.receiptNumber,
      `₹${formatFixedMoney(existing.payment.amount)}`,
      `₹${formatFixedMoney(existing.customer.currentBalance)}`,
      existing.customer.passbookToken && existing.customer.passbookEnabled
        ? `/khata/${existing.customer.passbookToken}`
        : "Thank you!",
    ];
  } else if (existing.customer) {
    templateParams = [
      existing.customer.name,
      existing.store.name,
      `₹${formatFixedMoney(existing.customer.currentBalance)}`,
      existing.customer.passbookToken ? `/khata/${existing.customer.passbookToken}` : existing.store.name,
    ];
  }

  const webhook = await tryWebhookDispatch({
    recipientPhone: existing.recipientPhone,
    messageBody: existing.messageBody,
    messageType: existing.messageType,
    templateParams,
  });

  const nextStatus = webhook.dispatched
    ? "SENT_API"
    : webhook.errorMessage
      ? "FAILED"
      : "QUEUED_LINK";

  return prisma.$transaction(async (tx) => {
    const updated = await tx.whatsAppOutbox.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        externalMessageId: webhook.externalMessageId ?? existing.externalMessageId,
        errorMessage: webhook.dispatched ? null : (webhook.errorMessage ?? null),
      },
      include: OUTBOX_INCLUDE,
    });

    await recordAuditLog(tx, {
      storeId,
      actorUserId,
      action: "WHATSAPP_OUTBOX_RETRIED",
      entityType: "WhatsAppOutbox",
      entityId: existing.id,
      beforeJson: { status: existing.status, errorMessage: existing.errorMessage },
      afterJson: {
        status: updated.status,
        externalMessageId: updated.externalMessageId,
        errorMessage: updated.errorMessage,
      },
      ipAddress: ipAddress ?? null,
    });

    return mapOutboxDto(updated);
  });
}

export interface AutoWhatsAppOutcome {
  triggered: boolean;
  reason?: "replayed" | "disabled" | "no_phone" | "not_completed" | "error";
  outboxId?: string;
  status?: "QUEUED_LINK" | "SENT_API" | "FAILED";
  waMeUrl?: string;
  errorMessage?: string | null;
}

/**
 * Automatically dispatches or queues a WhatsApp bill after a completed sale if the store
 * enabled `autoSendWhatsAppBill` and the linked customer has a phone number.
 * Never throws or rolls back the completed sale.
 */
export async function triggerAutoWhatsAppForSale(params: {
  storeId: string;
  actorUserId: string;
  saleId: string;
  replayed?: boolean;
  baseUrl?: string;
}): Promise<AutoWhatsAppOutcome> {
  if (params.replayed) {
    return { triggered: false, reason: "replayed" };
  }
  try {
    const store = await prisma.store.findUnique({
      where: { id: params.storeId },
      select: { autoSendWhatsAppBill: true },
    });
    if (!store?.autoSendWhatsAppBill) {
      return { triggered: false, reason: "disabled" };
    }

    const sale = await prisma.sale.findFirst({
      where: { id: params.saleId, storeId: params.storeId },
      select: {
        status: true,
        customer: { select: { id: true, phone: true } },
      },
    });
    if (!sale || sale.status !== "COMPLETED") {
      return { triggered: false, reason: "not_completed" };
    }
    const phone = sale.customer?.phone?.trim();
    if (!phone) {
      return { triggered: false, reason: "no_phone" };
    }

    const res = await createWhatsAppOutboxEntry({
      storeId: params.storeId,
      actorUserId: params.actorUserId,
      idempotencyKey: `auto-wa-bill-${params.saleId}`,
      baseUrl: params.baseUrl,
      input: {
        messageType: "BILL_SHARE",
        saleId: params.saleId,
        customerId: sale.customer?.id,
        recipientPhone: phone,
      },
    });

    return {
      triggered: true,
      outboxId: res.data.id,
      status: res.data.status,
      waMeUrl: res.data.waMeUrl,
      errorMessage: res.data.errorMessage,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Auto WhatsApp dispatch failed";
    logger.warn({ err: message, saleId: params.saleId }, "Auto WhatsApp bill dispatch skipped");
    return { triggered: false, reason: "error", errorMessage: message };
  }
}

/**
 * Automatically dispatches or queues a WhatsApp payment receipt after an Udhaar repayment
 * if the store enabled `autoSendWhatsAppReceipt` and the customer has a phone number.
 * Never throws or rolls back the payment.
 */
export async function triggerAutoWhatsAppForPayment(params: {
  storeId: string;
  actorUserId: string;
  paymentId: string;
  replayed?: boolean;
  baseUrl?: string;
}): Promise<AutoWhatsAppOutcome> {
  if (params.replayed) {
    return { triggered: false, reason: "replayed" };
  }
  try {
    const store = await prisma.store.findUnique({
      where: { id: params.storeId },
      select: { autoSendWhatsAppReceipt: true },
    });
    if (!store?.autoSendWhatsAppReceipt) {
      return { triggered: false, reason: "disabled" };
    }

    const payment = await prisma.customerPayment.findFirst({
      where: { id: params.paymentId, storeId: params.storeId },
      select: {
        status: true,
        customer: { select: { id: true, phone: true } },
      },
    });
    if (!payment || payment.status !== "POSTED") {
      return { triggered: false, reason: "not_completed" };
    }
    const phone = payment.customer.phone?.trim();
    if (!phone) {
      return { triggered: false, reason: "no_phone" };
    }

    const res = await createWhatsAppOutboxEntry({
      storeId: params.storeId,
      actorUserId: params.actorUserId,
      idempotencyKey: `auto-wa-rcpt-${params.paymentId}`,
      baseUrl: params.baseUrl,
      input: {
        messageType: "PAYMENT_RECEIPT",
        paymentId: params.paymentId,
        customerId: payment.customer.id,
        recipientPhone: phone,
      },
    });

    return {
      triggered: true,
      outboxId: res.data.id,
      status: res.data.status,
      waMeUrl: res.data.waMeUrl,
      errorMessage: res.data.errorMessage,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Auto WhatsApp receipt dispatch failed";
    logger.warn(
      { err: message, paymentId: params.paymentId },
      "Auto WhatsApp payment receipt dispatch skipped",
    );
    return { triggered: false, reason: "error", errorMessage: message };
  }
}

export async function listWhatsAppOutbox(
  storeId: string,
  filters?: { customerId?: string; saleId?: string; limit?: number },
): Promise<WhatsAppOutboxDto[]> {
  const where: Prisma.WhatsAppOutboxWhereInput = { storeId };
  if (filters?.customerId) where.customerId = filters.customerId;
  if (filters?.saleId) where.saleId = filters.saleId;

  const rows = await prisma.whatsAppOutbox.findMany({
    where,
    orderBy: [{ createdAt: "desc" }],
    take: Math.min(100, Math.max(1, filters?.limit ?? 25)),
    include: OUTBOX_INCLUDE,
  });

  return rows.map(mapOutboxDto);
}

export function buildOrderStatusWhatsAppText(params: {
  storeName: string;
  orderNumber: string;
  statusLabel: string;
  grandTotal: string;
  extraNote?: string | null;
  trackingUrl?: string | null;
}): string {
  const lines = [
    `*${params.storeName}*`,
    `Online Order *${params.orderNumber}*`,
    `Status: *${params.statusLabel}*`,
    `Order Total: ₹${params.grandTotal}`,
  ];
  if (params.extraNote) {
    lines.push(params.extraNote);
  }
  if (params.trackingUrl) {
    lines.push(`Track order: ${params.trackingUrl}`);
  }
  lines.push("Thank you for shopping with us!");
  return lines.join("\n");
}

export async function sendOrderStatusWhatsAppNotification(params: {
  tenantId: string;
  storeId: string;
  storeName: string;
  actorUserId: string;
  orderNumber: string;
  recipientPhone: string;
  statusLabel: string;
  grandTotal: string;
  extraNote?: string | null;
  trackingUrl?: string | null;
}): Promise<{ triggered: boolean; waMeUrl?: string; status?: string }> {
  try {
    const normalizedPhone = normalizeIndianPhone(params.recipientPhone);
    const messageBody = buildOrderStatusWhatsAppText({
      storeName: params.storeName,
      orderNumber: params.orderNumber,
      statusLabel: params.statusLabel,
      grandTotal: params.grandTotal,
      extraNote: params.extraNote,
      trackingUrl: params.trackingUrl,
    });
    const waMeUrl = buildWaMeUrl(normalizedPhone, messageBody);

    const webhook = await tryWebhookDispatch({
      recipientPhone: normalizedPhone,
      messageBody,
      messageType: "ORDER_UPDATE",
      templateParams: [
        params.storeName,
        params.orderNumber,
        params.statusLabel,
        `₹${params.grandTotal}`,
        params.extraNote || "-",
      ],
    });

    const status = webhook.dispatched
      ? "SENT_API"
      : webhook.errorMessage
        ? "FAILED"
        : "QUEUED_LINK";

    await withTenantTx({ tenantId: params.tenantId, storeId: params.storeId }, async (tx) => {
      await tx.whatsAppOutbox.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          recipientPhone: normalizedPhone,
          messageType: "ORDER_UPDATE",
          messageBody,
          waMeUrl,
          status,
          externalMessageId: webhook.externalMessageId ?? null,
          errorMessage: webhook.errorMessage ?? null,
          createdByUserId: params.actorUserId,
        },
      });
    });

    return { triggered: true, waMeUrl, status };
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : "Order WhatsApp notification failed" },
      "Best-effort order WhatsApp notification skipped",
    );
    return { triggered: false };
  }
}
