/**
 * Pure ESC/POS raw command byte generator for 80mm (48 chars) and 58mm (32 chars)
 * Indian Kirana thermal POS receipt printers (Epson/Star/Tvse/Posiflex compatible).
 */

export type ThermalPaperWidth = 58 | 80;

export interface EscPosReceiptInput {
  paperWidth?: ThermalPaperWidth;
  store: {
    name: string;
    address: string | null;
    phone: string | null;
    gstin: string | null;
    receiptHeader: string | null;
    receiptFooter: string | null;
  };
  invoiceNumber: string | null;
  saleDate: string;
  customerName?: string | null;
  cashierName: string;
  items: Array<{
    productName: string;
    unitQty: string;
    unitSymbol: string;
    unitPrice: string;
    lineTotal: string;
  }>;
  discountAmount: string;
  taxableAmount: string;
  taxAmount: string;
  grandTotal: string;
  paidAmount: string;
  creditAmount: string;
  payments: Array<{ paymentMethod: string; amount: string }>;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40]; // ESC @ Initialize printer
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_DOUBLE_HEIGHT_ON = [ESC, 0x21, 0x10];
const CMD_NORMAL_SIZE = [ESC, 0x21, 0x00];
const CMD_FEED_AND_CUT = [LF, LF, LF, GS, 0x56, 0x00]; // GS V 0 Full cut

function toAsciiBytes(text: string): number[] {
  // Thermal printers use ASCII / CP437 by default; sanitize non-ASCII smoothly
  const clean = text.replace(/₹/g, "Rs.").replace(/[^\x20-\x7e]/g, " ");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    out.push(clean.charCodeAt(i) & 0x7f);
  }
  return out;
}

function padPair(left: string, right: string, cols: number): string {
  const maxLeft = Math.max(1, cols - right.length - 1);
  const trimmedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, cols - trimmedLeft.length - right.length);
  return `${trimmedLeft}${" ".repeat(spaces)}${right}`;
}

export function buildEscPosReceiptBytes(input: EscPosReceiptInput): Uint8Array {
  const cols = (input.paperWidth ?? 80) === 58 ? 32 : 48;
  const divider = "-".repeat(cols);
  const bytes: number[] = [];

  const pushCmd = (cmd: number[]) => bytes.push(...cmd);
  const pushLine = (text = "") => {
    bytes.push(...toAsciiBytes(text), LF);
  };

  pushCmd(CMD_INIT);

  // Header
  pushCmd(CMD_ALIGN_CENTER);
  pushCmd(CMD_BOLD_ON);
  pushCmd(CMD_DOUBLE_HEIGHT_ON);
  pushLine(input.store.name.slice(0, cols));
  pushCmd(CMD_NORMAL_SIZE);
  pushCmd(CMD_BOLD_OFF);

  if (input.store.address) pushLine(input.store.address.slice(0, cols));
  if (input.store.phone) pushLine(`Ph: ${input.store.phone}`);
  if (input.store.gstin) pushLine(`GSTIN: ${input.store.gstin}`);
  if (input.store.receiptHeader) pushLine(input.store.receiptHeader.slice(0, cols));

  pushCmd(CMD_ALIGN_LEFT);
  pushLine(divider);
  pushLine(padPair(`Inv: ${input.invoiceNumber || "HELD"}`, `By: ${input.cashierName}`, cols));
  pushLine(
    padPair(
      `Cust: ${(input.customerName || "Walk-in").slice(0, 16)}`,
      new Date(input.saleDate).toLocaleDateString("en-IN"),
      cols,
    ),
  );
  pushLine(divider);

  // Items
  for (const it of input.items) {
    pushLine(it.productName.slice(0, cols));
    const qtyRate = `  ${it.unitQty} ${it.unitSymbol} x ${it.unitPrice}`;
    const total = `Rs.${it.lineTotal}`;
    pushLine(padPair(qtyRate, total, cols));
  }

  pushLine(divider);
  if (Number(input.discountAmount) > 0) {
    pushLine(padPair("Discount", `-Rs.${input.discountAmount}`, cols));
  }
  pushLine(padPair("Taxable Value", `Rs.${input.taxableAmount}`, cols));
  pushLine(padPair("GST Total", `Rs.${input.taxAmount}`, cols));

  pushCmd(CMD_BOLD_ON);
  pushLine(padPair("GRAND TOTAL", `Rs.${input.grandTotal}`, cols));
  pushCmd(CMD_BOLD_OFF);

  pushLine(padPair("Paid Amount", `Rs.${input.paidAmount}`, cols));
  if (Number(input.creditAmount) > 0) {
    pushCmd(CMD_BOLD_ON);
    pushLine(padPair("UDHAAR DUE", `Rs.${input.creditAmount}`, cols));
    pushCmd(CMD_BOLD_OFF);
  }

  if (input.payments.length > 0) {
    pushLine(divider);
    for (const p of input.payments) {
      pushLine(padPair(`Paid via ${p.paymentMethod}`, `Rs.${p.amount}`, cols));
    }
  }

  pushLine(divider);
  pushCmd(CMD_ALIGN_CENTER);
  pushLine(input.store.receiptFooter || "Thank you! Visit again.");
  pushCmd(CMD_ALIGN_LEFT);
  pushCmd(CMD_FEED_AND_CUT);

  return new Uint8Array(bytes);
}
