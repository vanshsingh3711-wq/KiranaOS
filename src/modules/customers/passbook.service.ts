import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty, toDecimal } from "@/shared/decimal/money";
import { notFoundError, validationError } from "@/shared/errors/domain-error";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { getSaleById } from "@/modules/pos/sale.service";

export function getPassbookCookieName(passbookToken: string): string {
  return `kirana_khata_${passbookToken.slice(0, 12)}`;
}

function getHmacSecret(): string {
  return process.env.SESSION_SECRET || "kiranaos-passbook-dev-secret";
}

export function extractPhoneLast4(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return null;
  return digits.slice(-4);
}

export function maskCustomerPhone(phone: string | null | undefined): string | null {
  const last4 = extractPhoneLast4(phone);
  if (!last4) return null;
  return `••••••${last4}`;
}

export function maskCustomerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Customer";
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]} ${parts[1]!.charAt(0).toUpperCase()}.`;
}

export function signPassbookUnlockCookie(params: {
  customerId: string;
  passbookToken: string;
  phoneLast4: string;
}): string {
  return createHmac("sha256", getHmacSecret())
    .update(`${params.customerId}:${params.passbookToken}:${params.phoneLast4}`)
    .digest("hex");
}

export function isPassbookUnlockCookieValid(params: {
  cookieValue: string | undefined;
  customerId: string;
  passbookToken: string;
  phoneLast4: string | null;
}): boolean {
  if (!params.phoneLast4) return true;
  if (!params.cookieValue) return false;
  const expected = signPassbookUnlockCookie({
    customerId: params.customerId,
    passbookToken: params.passbookToken,
    phoneLast4: params.phoneLast4,
  });
  const a = Buffer.from(params.cookieValue, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function buildStoreUpiPayUrl(params: {
  upiId: string | null | undefined;
  storeName: string;
  amount: string;
  customerName: string;
}): string | null {
  const vpa = params.upiId?.trim();
  const amtNum = Number(params.amount);
  if (!vpa || !Number.isFinite(amtNum) || amtNum <= 0) return null;
  const qs = new URLSearchParams({
    pa: vpa,
    pn: params.storeName,
    am: amtNum.toFixed(2),
    cu: "INR",
    tn: `Khata payment - ${params.customerName}`,
  });
  return `upi://pay?${qs.toString()}`;
}

export interface PublicPassbookLockedData {
  status: "LOCKED";
  token: string;
  store: {
    name: string;
    phone: string | null;
    address: string | null;
  };
  maskedCustomerName: string;
  maskedPhone: string | null;
}

export interface PublicPassbookUnlockedData {
  status: "UNLOCKED";
  token: string;
  requiresVerification: boolean;
  store: {
    name: string;
    phone: string | null;
    address: string | null;
    gstin: string | null;
    gstRegistrationType: string;
    upiId: string | null;
  };
  customer: {
    id: string;
    name: string;
    phone: string | null;
    currentBalance: string;
    creditLimit: string | null;
    paymentTermsDays: number;
    upiPayUrl: string | null;
  };
  summary: {
    totalBillsCount: number;
    totalSpentAmount: string;
    totalPaidAmount: string;
    totalPaymentsCount: number;
  };
  bills: Array<{
    id: string;
    invoiceNumber: string | null;
    saleDate: string;
    status: string;
    subtotalGross: string;
    discountAmount: string;
    taxAmount: string;
    grandTotal: string;
    paidAmount: string;
    creditAmount: string;
    voidReason: string | null;
    pdfUrl: string;
    payments: Array<{
      paymentMethod: string;
      amount: string;
      referenceNumber: string | null;
    }>;
    items: Array<{
      id: string;
      productName: string;
      unitQty: string;
      unitSymbol: string;
      unitPrice: string;
      discountAmount: string;
      lineTotal: string;
    }>;
  }>;
  payments: Array<{
    id: string;
    receiptNumber: string;
    amount: string;
    paymentMethod: string;
    referenceNumber: string | null;
    receivedDate: string;
    status: string;
    notes: string | null;
  }>;
  ledgerEntries: Array<{
    id: string;
    entryType: string;
    referenceType: string;
    debitAmount: string;
    creditAmount: string;
    balanceAfter: string;
    entryDate: string;
    notes: string | null;
    isDebit: boolean;
  }>;
}

export type PublicPassbookResult = PublicPassbookLockedData | PublicPassbookUnlockedData;

export async function getPublicPassbookByToken(
  token: string,
  unlockCookieValue?: string,
): Promise<PublicPassbookResult | null> {
  const cleanToken = token.trim();
  if (cleanToken.length < 16 || cleanToken.length > 64) {
    return null;
  }

  const customer = await prisma.customer.findUnique({
    where: { passbookToken: cleanToken },
    include: {
      store: {
        select: {
          id: true,
          name: true,
          phone: true,
          address: true,
          gstin: true,
          gstRegistrationType: true,
          upiId: true,
        },
      },
    },
  });

  if (!customer || !customer.passbookEnabled || !customer.isActive) {
    return null;
  }

  const last4 = extractPhoneLast4(customer.phone);
  const unlocked = isPassbookUnlockCookieValid({
    cookieValue: unlockCookieValue,
    customerId: customer.id,
    passbookToken: customer.passbookToken,
    phoneLast4: last4,
  });

  if (!unlocked) {
    return {
      status: "LOCKED",
      token: customer.passbookToken,
      store: {
        name: customer.store.name,
        phone: customer.store.phone,
        address: customer.store.address,
      },
      maskedCustomerName: maskCustomerName(customer.name),
      maskedPhone: maskCustomerPhone(customer.phone),
    };
  }

  const [sales, payments, ledgerEntries] = await Promise.all([
    prisma.sale.findMany({
      where: {
        storeId: customer.storeId,
        customerId: customer.id,
        status: { not: "HELD" },
      },
      orderBy: [{ saleDate: "desc" }],
      take: 60,
      include: {
        items: {
          select: {
            id: true,
            productNameSnapshot: true,
            unitQty: true,
            unitSymbolSnapshot: true,
            unitPrice: true,
            discountAmount: true,
            lineTotal: true,
          },
        },
        payments: {
          orderBy: [{ receivedAt: "asc" }],
          select: {
            paymentMethod: true,
            amount: true,
            referenceNumber: true,
          },
        },
      },
    }),
    prisma.customerPayment.findMany({
      where: {
        storeId: customer.storeId,
        customerId: customer.id,
      },
      orderBy: [{ receivedDate: "desc" }],
      take: 60,
      select: {
        id: true,
        receiptNumber: true,
        amount: true,
        paymentMethod: true,
        referenceNumber: true,
        receivedDate: true,
        status: true,
        notes: true,
      },
    }),
    prisma.customerLedgerEntry.findMany({
      where: {
        storeId: customer.storeId,
        customerId: customer.id,
      },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: 80,
      select: {
        id: true,
        entryType: true,
        referenceType: true,
        debitAmount: true,
        creditAmount: true,
        balanceAfter: true,
        entryDate: true,
        notes: true,
      },
    }),
  ]);

  let totalSpent = toDecimal(0);
  let totalPaidAtCounter = toDecimal(0);
  for (const s of sales) {
    if (s.status !== "CANCELLED") {
      totalSpent = totalSpent.plus(s.grandTotal);
      totalPaidAtCounter = totalPaidAtCounter.plus(s.paidAmount);
    }
  }
  let totalRepayments = toDecimal(0);
  for (const p of payments) {
    if (p.status === "POSTED") {
      totalRepayments = totalRepayments.plus(p.amount);
    }
  }

  const currentBalStr = formatFixedMoney(customer.currentBalance);

  return {
    status: "UNLOCKED",
    token: customer.passbookToken,
    requiresVerification: Boolean(last4),
    store: {
      name: customer.store.name,
      phone: customer.store.phone,
      address: customer.store.address,
      gstin: customer.store.gstin,
      gstRegistrationType: customer.store.gstRegistrationType,
      upiId: customer.store.upiId,
    },
    customer: {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      currentBalance: currentBalStr,
      creditLimit: customer.creditLimit !== null ? formatFixedMoney(customer.creditLimit) : null,
      paymentTermsDays: customer.paymentTermsDays,
      upiPayUrl: buildStoreUpiPayUrl({
        upiId: customer.store.upiId,
        storeName: customer.store.name,
        amount: currentBalStr,
        customerName: customer.name,
      }),
    },
    summary: {
      totalBillsCount: sales.filter((s) => s.status !== "CANCELLED").length,
      totalSpentAmount: formatFixedMoney(totalSpent),
      totalPaidAmount: formatFixedMoney(totalPaidAtCounter.plus(totalRepayments)),
      totalPaymentsCount: payments.filter((p) => p.status === "POSTED").length,
    },
    bills: sales.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      saleDate: s.saleDate.toISOString(),
      status: s.status,
      subtotalGross: formatFixedMoney(s.subtotalGross),
      discountAmount: formatFixedMoney(s.discountAmount),
      taxAmount: formatFixedMoney(s.taxAmount),
      grandTotal: formatFixedMoney(s.grandTotal),
      paidAmount: formatFixedMoney(s.paidAmount),
      creditAmount: formatFixedMoney(s.creditAmount),
      voidReason: s.voidReason,
      pdfUrl: `/api/public/khata/${encodeURIComponent(customer.passbookToken)}/sales/${s.id}/pdf`,
      payments: s.payments.map((pay) => ({
        paymentMethod: pay.paymentMethod,
        amount: formatFixedMoney(pay.amount),
        referenceNumber: pay.referenceNumber,
      })),
      items: s.items.map((it) => ({
        id: it.id,
        productName: it.productNameSnapshot,
        unitQty: formatFixedQty(it.unitQty),
        unitSymbol: it.unitSymbolSnapshot,
        unitPrice: formatFixedMoney(it.unitPrice),
        discountAmount: formatFixedMoney(it.discountAmount),
        lineTotal: formatFixedMoney(it.lineTotal),
      })),
    })),
    payments: payments.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      amount: formatFixedMoney(p.amount),
      paymentMethod: p.paymentMethod,
      referenceNumber: p.referenceNumber,
      receivedDate: p.receivedDate.toISOString(),
      status: p.status,
      notes: p.notes,
    })),
    ledgerEntries: ledgerEntries.map((r) => ({
      id: r.id,
      entryType: r.entryType,
      referenceType: r.referenceType,
      debitAmount: formatFixedMoney(r.debitAmount),
      creditAmount: formatFixedMoney(r.creditAmount),
      balanceAfter: formatFixedMoney(r.balanceAfter),
      entryDate: r.entryDate.toISOString(),
      notes: r.notes,
      isDebit: toDecimal(r.debitAmount).greaterThan(0),
    })),
  };
}

export async function verifyPassbookPhoneLast4(token: string, last4Input: string) {
  const cleanDigits = last4Input.replace(/\D/g, "");
  if (cleanDigits.length !== 4) {
    throw validationError("Enter the last 4 digits of your registered mobile number");
  }

  const customer = await prisma.customer.findUnique({
    where: { passbookToken: token.trim() },
    select: {
      id: true,
      phone: true,
      passbookToken: true,
      passbookEnabled: true,
      isActive: true,
    },
  });

  if (!customer || !customer.passbookEnabled || !customer.isActive) {
    throw notFoundError("Customer passbook link not found or disabled");
  }

  const expectedLast4 = extractPhoneLast4(customer.phone);
  if (!expectedLast4) {
    return {
      cookieName: getPassbookCookieName(customer.passbookToken),
      cookieValue: "",
      verified: true,
    };
  }

  if (cleanDigits !== expectedLast4) {
    throw validationError("Last 4 digits do not match the mobile number registered at the store");
  }

  return {
    cookieName: getPassbookCookieName(customer.passbookToken),
    cookieValue: signPassbookUnlockCookie({
      customerId: customer.id,
      passbookToken: customer.passbookToken,
      phoneLast4: expectedLast4,
    }),
    verified: true,
  };
}

export async function getPublicPassbookSaleDetail(params: {
  token: string;
  saleId: string;
  unlockCookieValue?: string;
}) {
  const customer = await prisma.customer.findUnique({
    where: { passbookToken: params.token.trim() },
    select: {
      id: true,
      storeId: true,
      phone: true,
      passbookToken: true,
      passbookEnabled: true,
      isActive: true,
    },
  });

  if (!customer || !customer.passbookEnabled || !customer.isActive) {
    throw notFoundError("Customer passbook link not found or disabled");
  }

  const last4 = extractPhoneLast4(customer.phone);
  const unlocked = isPassbookUnlockCookieValid({
    cookieValue: params.unlockCookieValue,
    customerId: customer.id,
    passbookToken: customer.passbookToken,
    phoneLast4: last4,
  });

  if (!unlocked) {
    throw validationError("Verify your mobile number before downloading receipts");
  }

  const sale = await getSaleById(customer.storeId, params.saleId, false);
  if (sale.customer?.id !== customer.id || sale.status === "HELD") {
    throw notFoundError("Invoice not found in this customer passbook");
  }

  return sale;
}

export async function updateCustomerPassbookSettings(params: {
  storeId: string;
  customerId: string;
  actorUserId: string;
  action: "REGENERATE" | "ENABLE" | "DISABLE";
  ipAddress?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findFirst({
      where: { id: params.customerId, storeId: params.storeId },
    });
    if (!existing) {
      throw notFoundError("Customer not found");
    }

    const nextToken =
      params.action === "REGENERATE" ? randomBytes(24).toString("base64url") : existing.passbookToken;
    const nextEnabled =
      params.action === "DISABLE" ? false : params.action === "ENABLE" ? true : existing.passbookEnabled;

    const updated = await tx.customer.update({
      where: { id: existing.id },
      data: {
        passbookToken: nextToken,
        passbookEnabled: nextEnabled,
      },
      select: {
        id: true,
        passbookToken: true,
        passbookEnabled: true,
      },
    });

    await recordAuditLog(tx, {
      storeId: params.storeId,
      actorUserId: params.actorUserId,
      action: "CUSTOMER_PASSBOOK_UPDATED",
      entityType: "Customer",
      entityId: existing.id,
      beforeJson: {
        passbookEnabled: existing.passbookEnabled,
        tokenSuffix: existing.passbookToken.slice(-6),
      },
      afterJson: {
        action: params.action,
        passbookEnabled: updated.passbookEnabled,
        tokenSuffix: updated.passbookToken.slice(-6),
      },
      ipAddress: params.ipAddress ?? null,
    });

    return updated;
  });
}
