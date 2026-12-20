import { recordAuditLog } from "@/modules/audit/audit.service";
import type { UpdateStoreInput } from "@/modules/store/schema";
import { roundQty } from "@/shared/decimal/money";
import { prisma } from "@/shared/db/prisma";
import { notFoundError } from "@/shared/errors/domain-error";

export interface StoreProfileDto {
  id: string;
  businessId: string;
  businessName: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  upiId: string | null;
  gstin: string | null;
  gstRegistrationType: "UNREGISTERED" | "COMPOSITION" | "REGULAR";
  currency: string;
  timezone: string;
  defaultLocale: "en" | "hi" | "mr";
  receiptHeader: string | null;
  receiptFooter: string | null;
  allowNegativeStock: boolean;
  autoSendWhatsAppBill: boolean;
  autoSendWhatsAppReceipt: boolean;
  expiryAlertDays: number;
  defaultMinStock: string;
}

function mapStoreDto(
  store: {
    id: string;
    businessId: string;
    name: string;
    code: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    upiId: string | null;
    gstin: string | null;
    gstRegistrationType: "UNREGISTERED" | "COMPOSITION" | "REGULAR";
    currency: string;
    timezone: string;
    defaultLocale: "en" | "hi" | "mr";
    receiptHeader: string | null;
    receiptFooter: string | null;
    allowNegativeStock: boolean;
    autoSendWhatsAppBill: boolean;
    autoSendWhatsAppReceipt: boolean;
    expiryAlertDays: number;
    defaultMinStock: { toFixed: (digits: number) => string };
  },
  businessName: string,
): StoreProfileDto {
  return {
    id: store.id,
    businessId: store.businessId,
    businessName,
    name: store.name,
    code: store.code,
    address: store.address,
    phone: store.phone,
    email: store.email,
    upiId: store.upiId,
    gstin: store.gstin,
    gstRegistrationType: store.gstRegistrationType,
    currency: store.currency,
    timezone: store.timezone,
    defaultLocale: store.defaultLocale,
    receiptHeader: store.receiptHeader,
    receiptFooter: store.receiptFooter,
    allowNegativeStock: store.allowNegativeStock,
    autoSendWhatsAppBill: store.autoSendWhatsAppBill,
    autoSendWhatsAppReceipt: store.autoSendWhatsAppReceipt,
    expiryAlertDays: store.expiryAlertDays,
    defaultMinStock: store.defaultMinStock.toFixed(3),
  };
}

export async function getStoreProfile(storeId: string): Promise<StoreProfileDto> {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    include: { business: true },
  });

  if (!store) {
    throw notFoundError("Store not found");
  }

  return mapStoreDto(store, store.business.name);
}

export async function updateStoreProfile(
  storeId: string,
  actorUserId: string,
  input: UpdateStoreInput,
  ipAddress?: string | null,
): Promise<StoreProfileDto> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.store.findUnique({
      where: { id: storeId },
      include: { business: true },
    });
    if (!existing) {
      throw notFoundError("Store not found");
    }

    const beforeDto = mapStoreDto(existing, existing.business.name);

    const updated = await tx.store.update({
      where: { id: storeId },
      data: {
        name: input.name,
        address: input.address,
        phone: input.phone,
        email: input.email,
        upiId: input.upiId,
        gstRegistrationType: input.gstRegistrationType,
        gstin: input.gstin,
        defaultLocale: input.defaultLocale,
        receiptHeader: input.receiptHeader,
        receiptFooter: input.receiptFooter,
        allowNegativeStock: input.allowNegativeStock,
        ...(input.autoSendWhatsAppBill !== undefined
          ? { autoSendWhatsAppBill: input.autoSendWhatsAppBill }
          : {}),
        ...(input.autoSendWhatsAppReceipt !== undefined
          ? { autoSendWhatsAppReceipt: input.autoSendWhatsAppReceipt }
          : {}),
        expiryAlertDays: input.expiryAlertDays,
        defaultMinStock: roundQty(input.defaultMinStock),
      },
      include: { business: true },
    });

    const afterDto = mapStoreDto(updated, updated.business.name);

    await recordAuditLog(tx, {
      storeId,
      actorUserId,
      action: "STORE_SETTINGS_CHANGED",
      entityType: "Store",
      entityId: storeId,
      beforeJson: beforeDto,
      afterJson: afterDto,
      ipAddress: ipAddress ?? null,
    });

    return afterDto;
  });
}
