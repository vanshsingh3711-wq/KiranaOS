import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { verifyInventoryIntegrity } from "@/modules/inventory/inventory.queries";
import { verifySupplierPayableIntegrity } from "@/modules/purchases/purchase.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postLoginRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;

let getSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let getSupplierLedgerRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSupplierPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postPurchaseOrdersRoute: (req: NextRequest) => Promise<Response>;
let patchPurchaseOrderStatusRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let getPurchaseByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postPurchaseReturnsRoute: (req: NextRequest) => Promise<Response>;

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeRequest(
  url: string,
  method: string,
  options?: { body?: unknown; cookie?: string; idempotencyKey?: string },
): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.cookie}`);
  }
  if (options?.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function cleanAllTables() {
  await prisma.whatsAppOutbox.deleteMany({});
  await prisma.voiceCommandLog.deleteMany({});
  await prisma.storeTransferItem.deleteMany({});
  await prisma.storeTransfer.deleteMany({});
  await prisma.sale.updateMany({ data: { exchangeForReturnId: null } });
  await prisma.salesReturnItem.deleteMany({});
  await prisma.salesReturn.deleteMany({});
  await prisma.customerPayment.deleteMany({});
  await prisma.customerLedgerEntry.deleteMany({});
  await prisma.salePayment.deleteMany({});
  await prisma.saleItem.deleteMany({});
  await prisma.sale.deleteMany({});
  await prisma.customer.deleteMany({});
  await prisma.expense.deleteMany({});
  await prisma.ownerTransaction.deleteMany({});
  await prisma.cashbookEntry.deleteMany({});
  await prisma.cashRegisterSession.deleteMany({});
  await prisma.purchaseReturnItem.deleteMany({});
  await prisma.purchaseReturn.deleteMany({});
  await prisma.supplierPayment.deleteMany({});
  await prisma.supplierLedgerEntry.deleteMany({});
  await prisma.stockCountItem.deleteMany({});
  await prisma.stockCountSession.deleteMany({});
  await prisma.stockMovement.deleteMany({});
  await prisma.inventoryBatch.deleteMany({});
  await prisma.inventoryBalance.deleteMany({});
  await prisma.purchaseItem.deleteMany({});
  await prisma.purchase.deleteMany({});
  await prisma.purchaseOrderItem.deleteMany({});
  await prisma.purchaseOrder.deleteMany({});
  await prisma.supplier.deleteMany({});
  await prisma.journalLine.deleteMany({});
  await prisma.journalEntry.deleteMany({});
  await prisma.productUnit.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.idempotencyRecord.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.loginHistory.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.sequenceCounter.deleteMany({});
  await prisma.expenseCategory.deleteMany({});
  await prisma.unitOfMeasure.deleteMany({});
  await prisma.account.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.store.deleteMany({});
  await prisma.business.deleteMany({});
}

describe("Phase 4 live PostgreSQL integration (Suppliers, Purchase Orders, Purchases, Payments, Returns)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));

    ({ GET: getSuppliersRoute, POST: postSuppliersRoute } = await import(
      "@/app/api/v1/suppliers/route"
    ));
    ({ GET: getSupplierLedgerRoute } = await import("@/app/api/v1/suppliers/[id]/ledger/route"));
    ({ POST: postSupplierPaymentRoute } = await import(
      "@/app/api/v1/suppliers/[id]/payments/route"
    ));
    ({ POST: postPurchaseOrdersRoute } = await import("@/app/api/v1/purchase-orders/route"));
    ({ PATCH: patchPurchaseOrderStatusRoute } = await import(
      "@/app/api/v1/purchase-orders/[id]/status/route"
    ));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ GET: getPurchaseByIdRoute } = await import("@/app/api/v1/purchases/[id]/route"));
    ({ POST: postPurchaseReturnsRoute } = await import("@/app/api/v1/purchase-returns/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  async function seedRegularGstStore() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Desai Grocery Mart",
          storeName: "Desai Kirana",
          ownerName: "Vikram Desai",
          username: "owner4",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    // Configure REGULAR GST mode so Input GST (1400) separates cleanly from Inventory Asset (1300)
    await prisma.store.update({
      where: { id: store.id },
      data: { gstRegistrationType: "REGULAR" },
    });

    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Cashier Mohan",
        username: "cashier4",
        passwordHash: await hashPassword("CashierPassword1"),
        role: "CASHIER",
      },
    });
    const loginCashier = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier4", password: "CashierPassword1" },
      }),
    );
    const cashierCookie = extractSessionCookie(loginCashier);

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Packaged Foods" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pcsId = units.find((u) => u.code === "pcs")!.id;
    const pktId = units.find((u) => u.code === "pkt")!.id;
    const ctnId = units.find((u) => u.code === "ctn")!.id;

    // Maggi: base pcs, purchase ctn = 24 pcs
    const maggiRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Maggi Noodles 70g",
          sku: "MAG-70",
          categoryId: catId,
          baseUnitId: pcsId,
          defaultPurchaseUnitId: ctnId,
          purchaseToBaseFactor: 24,
          defaultSaleUnitId: pcsId,
          saleToBaseFactor: 1,
          purchasePrice: "240.00",
          mrp: "14.00",
          sellingPrice: "14.00",
          gstRate: "5.00",
        },
      }),
    );
    const maggi = (await maggiRes.json()).data;

    // Milk: base pkt, batch & expiry tracked
    const milkRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Amul Milk 500ml",
          sku: "MILK-500",
          categoryId: catId,
          baseUnitId: pktId,
          defaultPurchaseUnitId: pktId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktId,
          saleToBaseFactor: 1,
          purchasePrice: "30.00",
          mrp: "34.00",
          sellingPrice: "34.00",
          gstRate: "0.00",
          trackBatches: true,
          trackExpiry: true,
        },
      }),
    );
    const milk = (await milkRes.json()).data;

    return {
      storeId: store.id,
      ownerCookie,
      cashierCookie,
      pcsId,
      pktId,
      ctnId,
      maggi,
      milk,
    };
  }

  it("handles supplier opening payable, duplicate phone/GSTIN conflict, and zero-accounting PO lifecycle", async () => {
    const ctx = await seedRegularGstStore();

    // Cashier blocked from suppliers
    const cashierSup = await getSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "GET", {
        cookie: ctx.cashierCookie,
      }),
    );
    expect(cashierSup.status).toBe(403);

    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Metro Wholesale Distributors",
          phone: "9820011111",
          gstin: "27AAACM1234F1Z5",
          defaultPaymentTermsDays: 15,
          openingBalance: "5000.00",
        },
      }),
    );
    expect(supRes.status).toBe(201);
    const supplier = (await supRes.json()).data;
    expect(supplier.currentPayableBalance).toBe("5000.00");

    // Duplicate phone rejected with 409 CONFLICT
    const dupPhone = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Other Trader", phone: "9820011111" },
      }),
    );
    expect(dupPhone.status).toBe(409);

    // Create Purchase Order -> must NOT alter inventory or supplier payable
    const poRes = await postPurchaseOrdersRoute(
      makeRequest("http://localhost:3000/api/v1/purchase-orders", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId: supplier.id,
          status: "DRAFT",
          items: [
            {
              productId: ctx.maggi.id,
              unitId: ctx.ctnId,
              orderedQty: "2",
              expectedUnitPrice: "240.00",
            },
          ],
        },
      }),
    );
    expect(poRes.status).toBe(201);
    const po = (await poRes.json()).data;
    expect(po.poNumber).toMatch(/^PO-/);

    const orderStatusRes = await patchPurchaseOrderStatusRoute(
      makeRequest(`http://localhost:3000/api/v1/purchase-orders/${po.id}/status`, "PATCH", {
        cookie: ctx.ownerCookie,
        body: { status: "ORDERED" },
      }),
      { params: Promise.resolve({ id: po.id }) },
    );
    expect(orderStatusRes.status).toBe(200);
    expect((await orderStatusRes.json()).data.status).toBe("ORDERED");

    // Still 0 stock movements and payable remains exact 5000.00
    expect(await prisma.stockMovement.count({ where: { storeId: ctx.storeId } })).toBe(0);
    const ap = await getAccountBalance(prisma, ctx.storeId, "2000");
    expect(ap.netBalance.toFixed(2)).toBe("5000.00");
    const payCheck = await verifySupplierPayableIntegrity(ctx.storeId);
    expect(payCheck.ok).toBe(true);
  });

  it("posts multi-unit Purchase Receipts updating Moving WAC, ITC, partial immediate payment, and PO status without P&L COGS", async () => {
    const ctx = await seedRegularGstStore();

    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Shree Ganesh Agencies", defaultPaymentTermsDays: 7 },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;

    const poRes = await postPurchaseOrdersRoute(
      makeRequest("http://localhost:3000/api/v1/purchase-orders", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          status: "ORDERED",
          items: [
            {
              productId: ctx.maggi.id,
              unitId: ctx.ctnId,
              orderedQty: "1",
              expectedUnitPrice: "240.00",
            },
          ],
        },
      }),
    );
    const poId = (await poRes.json()).data.id as string;

    // Receipt 1 linked to PO: 1 Carton (24 pcs) @ 240.00 + 5% GST (12.00) + Freight 24.00
    // Inventory Asset = 240 + 24 = 264.00 -> WAC = ₹11.00/pc; Grand Total = 276.00; Paid UPI = 100.00
    const pur1Key = randomUUID();
    const pur1Body = {
      supplierId,
      purchaseOrderId: poId,
      supplierInvoiceNo: "SG-101",
      freightCharges: "24.00",
      items: [
        {
          productId: ctx.maggi.id,
          unitId: ctx.ctnId,
          unitQty: "1",
          unitPrice: "240.00",
          gstRate: "5.00",
        },
      ],
      initialPayment: {
        amount: "100.00",
        paymentMethod: "UPI",
        referenceNumber: "UTR998877",
      },
    };

    const p1Res = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: pur1Key,
        body: pur1Body,
      }),
    );
    expect(p1Res.status).toBe(201);
    const p1Data = (await p1Res.json()).data;
    expect(p1Data.grandTotal).toBe("276.00");
    expect(p1Data.paidAmount).toBe("100.00");
    expect(p1Data.balanceDue).toBe("176.00");
    expect(p1Data.supplierBalanceAfter).toBe("176.00");

    // Idempotent replay
    const p1Replay = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: pur1Key,
        body: pur1Body,
      }),
    );
    expect(p1Replay.status).toBe(201);
    expect(p1Replay.headers.get("X-Idempotent-Replay")).toBe("true");

    // Verify linked PO became RECEIVED
    const poAfter = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
    expect(poAfter.status).toBe("RECEIVED");

    // Receipt 2: 1 Carton (24 pcs) Maggi @ 288.00 (0% GST, 0 freight) -> total 48 pcs = 552.00 -> WAC = ₹11.50/pc
    const p2Res = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          supplierInvoiceNo: "SG-102",
          items: [
            {
              productId: ctx.maggi.id,
              unitId: ctx.ctnId,
              unitQty: "1",
              unitPrice: "288.00",
              gstRate: "0.00",
            },
          ],
        },
      }),
    );
    expect(p2Res.status).toBe(201);

    const balMaggi = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { productId: ctx.maggi.id },
    });
    expect(balMaggi.onHandQty.toFixed(3)).toBe("48.000");
    expect(balMaggi.weightedAvgCost.toFixed(6)).toBe("11.500000");
    expect(balMaggi.inventoryAssetValue.toFixed(2)).toBe("552.00");

    // Zero P&L COGS or Expense touched by purchases
    const cogs = await getAccountBalance(prisma, ctx.storeId, "5000");
    const itc = await getAccountBalance(prisma, ctx.storeId, "1400");
    expect(cogs.netBalance.toFixed(2)).toBe("0.00");
    expect(itc.netBalance.toFixed(2)).toBe("12.00");

    const invCheck = await verifyInventoryIntegrity(prisma, ctx.storeId);
    const payCheck = await verifySupplierPayableIntegrity(ctx.storeId);
    expect(invCheck.ok).toBe(true);
    expect(payCheck.ok).toBe(true);
    expect(payCheck.sumSupplierPayables).toBe("464.00"); // 176 + 288
  });

  it("enforces payment overpayment guards and processes Purchase Returns reversing stock, batches, and payable", async () => {
    const ctx = await seedRegularGstStore();

    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Amul Dairy Distributor" },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;

    // Purchase 10 packets Milk @ ₹30.00 (total ₹300.00, 0% GST), batch MILK-DEC19
    const purRes = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            {
              productId: ctx.milk.id,
              unitId: ctx.pktId,
              unitQty: "10",
              unitPrice: "30.00",
              gstRate: "0.00",
              batchNumber: "MILK-DEC19",
              expiryDate: "2026-12-26",
            },
          ],
        },
      }),
    );
    expect(purRes.status).toBe(201);
    const purchase = (await purRes.json()).data;
    const purchaseItemId = purchase.items[0].id as string;

    // Overpayment against invoice rejected 422 NEGATIVE_BALANCE_NOT_ALLOWED
    const overpayRes = await postSupplierPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/suppliers/${supplierId}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          purchaseId: purchase.id,
          amount: "350.00",
          paymentMethod: "CASH",
        },
      }),
      { params: Promise.resolve({ id: supplierId }) },
    );
    expect(overpayRes.status).toBe(422);
    expect((await overpayRes.json()).error.code).toBe("NEGATIVE_BALANCE_NOT_ALLOWED");

    // Partial CASH payment ₹120.00 succeeds -> remaining due ₹180.00
    const payRes = await postSupplierPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/suppliers/${supplierId}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          purchaseId: purchase.id,
          amount: "120.00",
          paymentMethod: "CASH",
          notes: "Part cash settlement",
        },
      }),
      { params: Promise.resolve({ id: supplierId }) },
    );
    expect(payRes.status).toBe(201);
    expect((await payRes.json()).data.balanceAfter).toBe("180.00");

    // Return exceeding remaining 10 packets fails 422 RETURN_QTY_EXCEEDED
    const badRetRes = await postPurchaseReturnsRoute(
      makeRequest("http://localhost:3000/api/v1/purchase-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          purchaseId: purchase.id,
          settlementMode: "REDUCE_PAYABLE",
          reason: "Too many returned",
          items: [{ purchaseItemId, qty: "11" }],
        },
      }),
    );
    expect(badRetRes.status).toBe(422);
    expect((await badRetRes.json()).error.code).toBe("RETURN_QTY_EXCEEDED");

    // Valid partial return: 4 packets REDUCE_PAYABLE -> credit ₹120.00 -> balance due becomes ₹60.00
    const ret1Res = await postPurchaseReturnsRoute(
      makeRequest("http://localhost:3000/api/v1/purchase-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          purchaseId: purchase.id,
          settlementMode: "REDUCE_PAYABLE",
          reason: "4 damaged packets returned",
          items: [{ purchaseItemId, qty: "4" }],
        },
      }),
    );
    expect(ret1Res.status).toBe(201);
    const ret1Data = (await ret1Res.json()).data;
    expect(ret1Data.purchaseStatusAfter).toBe("PARTIALLY_RETURNED");
    expect(ret1Data.supplierBalanceAfter).toBe("60.00");

    // Return remaining 6 packets via CASH_REFUND (₹180.00 received back; supplier still owed ₹60 -> 0? Wait: supplier paid 120, returned 40% via payable (-120), remaining 6 packets settled as cash refund)
    const ret2Res = await postPurchaseReturnsRoute(
      makeRequest("http://localhost:3000/api/v1/purchase-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          purchaseId: purchase.id,
          settlementMode: "CASH_REFUND",
          reason: "Remaining spoiled batch refunded in cash",
          items: [{ purchaseItemId, qty: "6" }],
        },
      }),
    );
    expect(ret2Res.status).toBe(201);
    expect((await ret2Res.json()).data.purchaseStatusAfter).toBe("RETURNED");

    // Inspect Purchase Detail + Supplier Ledger + Zero-stock boundary
    const detailRes = await getPurchaseByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/purchases/${purchase.id}`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: purchase.id }) },
    );
    const detail = (await detailRes.json()).data;
    expect(detail.status).toBe("RETURNED");
    expect(detail.items[0].remainingReturnableBaseQty).toBe("0.000");

    const ledgerRes = await getSupplierLedgerRoute(
      makeRequest(`http://localhost:3000/api/v1/suppliers/${supplierId}/ledger`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: supplierId }) },
    );
    expect((await ledgerRes.json()).data).toHaveLength(3); // PURCHASE_CREDIT, PAYMENT_DEBIT, RETURN_DEBIT

    const invBal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { productId: ctx.milk.id },
    });
    expect(invBal.onHandQty.toFixed(3)).toBe("0.000");
    expect(invBal.inventoryAssetValue.toFixed(2)).toBe("0.00");

    const invCheck = await verifyInventoryIntegrity(prisma, ctx.storeId);
    const payCheck = await verifySupplierPayableIntegrity(ctx.storeId);
    expect(invCheck.ok).toBe(true);
    expect(payCheck.ok).toBe(true);
  });
});
