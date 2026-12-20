import { roundMoney, toDecimal, type DecimalInput } from "@/shared/decimal/money";

export type ScaleProtocol =
  | "AUTO"
  | "ESSAE_RS232"
  | "METTLER_SICS"
  | "CAS_SERIAL"
  | "USB_HID_POS"
  | "BLE_WEIGHT_SCALE";

export type ScaleTransportType = "SERIAL" | "HID" | "BLUETOOTH" | "MANUAL";

export type ScaleConnectionStatus =
  | "MANUAL_ONLY"
  | "CONNECTING"
  | "CONNECTED"
  | "UNAVAILABLE"
  | "DISCONNECTED"
  | "ERROR";

export interface ScaleWeightSample {
  grossKg: number;
  grossGrams: number;
  stable: boolean;
  zero: boolean;
  underZero: boolean;
  overload: boolean;
  unitDetected: "kg" | "g" | "L" | "ml";
  protocolMatched: ScaleProtocol;
  rawText: string;
  receivedAtMs: number;
}

export interface TareAndNetResult {
  grossGrams: number;
  tareGrams: number;
  zeroOffsetGrams: number;
  netGrams: number;
  grossKg: number;
  tareKg: number;
  netKg: number;
  isBelowZero: boolean;
  canSell: boolean;
}

export interface ScaleCapabilityReport {
  isSecureContext: boolean;
  serialAvailable: boolean;
  hidAvailable: boolean;
  bluetoothAvailable: boolean;
}

export interface ActiveScaleConnection {
  transport: ScaleTransportType;
  protocol: ScaleProtocol;
  deviceLabel: string;
  sendZeroCommand?: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

/**
 * Detects browser hardware transport availability without assuming support on
 * plain HTTP non-localhost origins or unsupported browsers.
 */
export function detectScaleCapabilities(): ScaleCapabilityReport {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      isSecureContext: false,
      serialAvailable: false,
      hidAvailable: false,
      bluetoothAvailable: false,
    };
  }
  const nav = navigator as unknown as {
    serial?: { requestPort?: unknown };
    hid?: { requestDevice?: unknown };
    bluetooth?: { requestDevice?: unknown };
  };
  return {
    isSecureContext: Boolean(window.isSecureContext),
    serialAvailable: typeof nav.serial?.requestPort === "function",
    hidAvailable: typeof nav.hid?.requestDevice === "function",
    bluetoothAvailable: typeof nav.bluetooth?.requestDevice === "function",
  };
}

function normalizeScaleUnit(rawUnit?: string): "kg" | "g" | "L" | "ml" {
  const u = (rawUnit ?? "kg").toLowerCase();
  if (u === "g" || u === "gm" || u === "gms") return "g";
  if (u === "ml") return "ml";
  if (u === "l" || u === "ltr") return "L";
  return "kg";
}

/**
 * Multi-protocol parser supporting Essae/Toledo/Contech/Equinox ASCII frames,
 * Mettler-Toledo SICS (`S S` / `S D` / `S I`), and CAS (`ST,NT` / `WT:`) frames.
 */
export function parseProtocolWeightFrame(
  rawFrame: string,
  protocol: ScaleProtocol = "AUTO",
  nowMs: number = Date.now(),
): ScaleWeightSample | null {
  const clean = rawFrame.replace(/[\r\n\0]+/g, "").trim();
  if (!clean) return null;

  // Overload / hardware fault markers (SICS "S I", "OL", "OVER", "ERR")
  if (/^(?:S\s*I|OL|OVER(?:LOAD)?|ERR)\b/i.test(clean) || /\b(?:OL|OVERLOAD)\b/i.test(clean)) {
    return {
      grossKg: 0,
      grossGrams: 0,
      stable: false,
      zero: false,
      underZero: false,
      overload: true,
      unitDetected: "kg",
      protocolMatched: protocol === "AUTO" ? "METTLER_SICS" : protocol,
      rawText: clean,
      receivedAtMs: nowMs,
    };
  }

  let matchedProtocol: ScaleProtocol = protocol;
  let unstable = false;

  // 1. Mettler-Toledo SICS ("S S   0.750 kg" stable vs "S D   0.750 kg" dynamic/unstable)
  const sicsMatch = clean.match(/^S\s*([SD])\s+([+-]?\s*\d+(?:\.\d{1,4})?)\s*(kg|g|gm|gms)?\b/i);
  if (sicsMatch && (protocol === "AUTO" || protocol === "METTLER_SICS")) {
    matchedProtocol = "METTLER_SICS";
    unstable = sicsMatch[1]!.toUpperCase() === "D";
  } else {
    // 2. Essae / Contech / Equinox / CAS ASCII frame ("ST,GS,+  0.750 kg" or "US,GS,+  0.750 kg")
    if (/^(?:US|UNSTABLE|U\s*,|U\s+D)/i.test(clean) || /,US,/i.test(clean)) {
      unstable = true;
    }
    if (protocol === "AUTO") {
      matchedProtocol = /^(?:WT:|ST,NT)/i.test(clean) ? "CAS_SERIAL" : "ESSAE_RS232";
    }
  }

  const numMatch = clean.match(/([+-]?\s*\d+(?:\.\d{1,4})?)\s*(kg|g|gm|gms|l|ltr|ml)?\b/i);
  if (!numMatch) return null;

  const rawNum = Number(numMatch[1]!.replace(/\s+/g, ""));
  if (!Number.isFinite(rawNum)) return null;

  const unitDetected = normalizeScaleUnit(numMatch[2]);
  const signedKg =
    unitDetected === "g" || unitDetected === "ml" ? rawNum / 1000 : rawNum;

  const underZero = signedKg < 0;
  const clampedKg = Math.max(0, Number(signedKg.toFixed(4)));
  const grossGrams = Math.round(clampedKg * 1000);

  return {
    grossKg: clampedKg,
    grossGrams,
    stable: !unstable && !underZero,
    zero: !underZero && grossGrams === 0,
    underZero,
    overload: false,
    unitDetected,
    protocolMatched: matchedProtocol,
    rawText: clean,
    receivedAtMs: nowMs,
  };
}

/**
 * Decodes standard USB HID POS Weighing Scale input report (Usage Page 0x8D).
 * Supports both 5-byte payload (with Report ID 0x02 stripped by WebHID) and 6-byte raw report.
 */
export function decodeUsbHidScaleReport(
  reportId: number,
  data: DataView,
  nowMs: number = Date.now(),
): ScaleWeightSample | null {
  if (data.byteLength < 5) return null;
  const offset = data.byteLength >= 6 && data.getUint8(0) === reportId ? 1 : 0;
  if (data.byteLength - offset < 5) return null;

  const statusByte = data.getUint8(offset);
  const unitByte = data.getUint8(offset + 1);
  const exponent = data.getInt8(offset + 2);
  const rawWeight = data.getUint16(offset + 3, true);

  // HID Usage Page 0x8D status codes:
  // 0x02 = Zero, 0x03 = In Motion (unstable), 0x04 = Stable non-zero,
  // 0x05 = Under Zero, 0x06 = Over Weight
  const overload = statusByte === 0x06 || statusByte === 0x01;
  const underZero = statusByte === 0x05;
  const unstable = statusByte === 0x03 || statusByte === 0x07 || statusByte === 0x08;
  const zero = statusByte === 0x02 || (!overload && !underZero && rawWeight === 0);
  const stable = !unstable && (statusByte === 0x04 || statusByte === 0x02) && !overload && !underZero;

  const scaledValue = rawWeight * Math.pow(10, exponent);
  // HID Unit codes: 0x02 = gram, 0x03 = kg, 0x0C = pound
  let grossKg = 0;
  let unitDetected: "kg" | "g" = "kg";
  if (unitByte === 0x02) {
    grossKg = scaledValue / 1000;
    unitDetected = "g";
  } else if (unitByte === 0x0c) {
    grossKg = scaledValue * 0.45359237;
    unitDetected = "kg";
  } else {
    grossKg = scaledValue;
    unitDetected = "kg";
  }

  const clampedKg = underZero || overload ? 0 : Math.max(0, Number(grossKg.toFixed(4)));
  const grossGrams = Math.round(clampedKg * 1000);

  return {
    grossKg: clampedKg,
    grossGrams,
    stable,
    zero: zero && grossGrams === 0,
    underZero,
    overload,
    unitDetected,
    protocolMatched: "USB_HID_POS",
    rawText: `HID[${statusByte.toString(16)},unit=${unitByte.toString(16)},exp=${exponent},val=${rawWeight}]`,
    receivedAtMs: nowMs,
  };
}

/**
 * Decodes Bluetooth GATT Weight Scale Measurement characteristic (0x2A9D).
 * Resolution is 0.005 kg for SI mass (bit 0 = 0) and 0.01 lb for Imperial (bit 0 = 1).
 */
export function decodeBleWeightMeasurement(
  data: DataView,
  nowMs: number = Date.now(),
): ScaleWeightSample | null {
  if (data.byteLength < 3) return null;
  const flags = data.getUint8(0);
  const isImperial = (flags & 0x01) !== 0;
  const rawVal = data.getUint16(1, true);

  // 0xFFFF in Bluetooth SIG 0x2A9D indicates unsuccessful/unstable measurement
  if (rawVal === 0xffff) {
    return {
      grossKg: 0,
      grossGrams: 0,
      stable: false,
      zero: false,
      underZero: false,
      overload: false,
      unitDetected: "kg",
      protocolMatched: "BLE_WEIGHT_SCALE",
      rawText: "BLE[UNSUCCESSFUL]",
      receivedAtMs: nowMs,
    };
  }

  const kg = isImperial ? rawVal * 0.01 * 0.45359237 : rawVal * 0.005;
  const clampedKg = Math.max(0, Number(kg.toFixed(4)));
  const grossGrams = Math.round(clampedKg * 1000);

  return {
    grossKg: clampedKg,
    grossGrams,
    stable: true,
    zero: grossGrams === 0,
    underZero: false,
    overload: false,
    unitDetected: "kg",
    protocolMatched: "BLE_WEIGHT_SCALE",
    rawText: `BLE[${rawVal * 5}g]`,
    receivedAtMs: nowMs,
  };
}

/**
 * Computes Gross, Zero Offset, Container Tare, and Net Weight in exact grams/ml.
 * Prevents negative sellable weight when container tare exceeds current gross reading.
 */
export function computeTareAndNetWeight(params: {
  grossGrams: number;
  zeroOffsetGrams?: number;
  tareGrams?: number;
}): TareAndNetResult {
  const rawGross = Math.max(0, Math.round(params.grossGrams || 0));
  const zeroOffsetGrams = Math.max(0, Math.round(params.zeroOffsetGrams ?? 0));
  const tareGrams = Math.max(0, Math.round(params.tareGrams ?? 0));

  const afterZero = rawGross - zeroOffsetGrams;
  const isBelowZero = afterZero < tareGrams;
  const netGrams = isBelowZero ? 0 : Math.max(0, afterZero - tareGrams);

  return {
    grossGrams: Math.max(0, afterZero),
    tareGrams,
    zeroOffsetGrams,
    netGrams,
    grossKg: Number((Math.max(0, afterZero) / 1000).toFixed(3)),
    tareKg: Number((tareGrams / 1000).toFixed(3)),
    netKg: Number((netGrams / 1000).toFixed(3)),
    isBelowZero,
    canSell: netGrams > 0 && !isBelowZero,
  };
}

/**
 * Decimal-safe monetary & quantity resolver for Weigh & Sell.
 * Preserves paise accuracy for sub-kilogram/sub-litre weights (e.g. 750g @ ₹140/kg = ₹105.00;
 * 750g @ ₹145/kg = ₹108.75 without 2-decimal per-gram rounding drift).
 */
export function computeMeasuredSaleLine(params: {
  netGramsOrMl: number;
  defaultSaleUnitSymbol: string;
  defaultSaleUnitPrice: DecimalInput;
}): {
  unitQty: string;
  unitPrice: string;
  amount: string;
} {
  const gramsOrMl = Math.max(0, Math.round(params.netGramsOrMl));
  const sym = params.defaultSaleUnitSymbol.trim().toLowerCase();
  const unitPriceDec = roundMoney(params.defaultSaleUnitPrice);

  const isMacroUnit = sym === "kg" || sym === "l" || sym === "ltr";
  if (isMacroUnit) {
    const qtyDec = toDecimal(gramsOrMl).dividedBy(1000);
    const amountDec = roundMoney(qtyDec.times(unitPriceDec));
    return {
      unitQty: qtyDec.toFixed(3),
      unitPrice: unitPriceDec.toFixed(2),
      amount: amountDec.toFixed(2),
    };
  }

  // Product is priced directly per gram / ml / small unit
  const qtyDec = toDecimal(gramsOrMl);
  const amountDec = roundMoney(qtyDec.times(unitPriceDec));
  return {
    unitQty: qtyDec.toFixed(0),
    unitPrice: unitPriceDec.toFixed(2),
    amount: amountDec.toFixed(2),
  };
}

/**
 * Connects to a USB-Serial / RS-232 weighing scale via Web Serial API.
 * Detects disconnection and errors safely; never commits sales automatically.
 */
export async function connectSerialScale(params: {
  protocol: ScaleProtocol;
  baudRate?: number;
  onSample: (sample: ScaleWeightSample) => void;
  onStatusChange: (status: ScaleConnectionStatus, message?: string) => void;
}): Promise<ActiveScaleConnection | null> {
  const caps = detectScaleCapabilities();
  if (!caps.serialAvailable) {
    params.onStatusChange(
      "UNAVAILABLE",
      caps.isSecureContext
        ? "Web Serial API is unavailable in this browser. Use Chrome/Edge or enter weight manually."
        : "USB/RS-232 Serial requires HTTPS or localhost. Use manual weight presets below.",
    );
    return null;
  }

  type SerialPortLike = {
    open: (opts: { baudRate: number }) => Promise<void>;
    close: () => Promise<void>;
    readable: ReadableStream<Uint8Array> | null;
    writable: WritableStream<Uint8Array> | null;
    addEventListener?: (event: string, cb: () => void) => void;
    removeEventListener?: (event: string, cb: () => void) => void;
  };
  const serialApi = (
    navigator as unknown as { serial: { requestPort: () => Promise<SerialPortLike> } }
  ).serial;

  params.onStatusChange("CONNECTING", "Select USB/RS-232 scale port...");
  let port: SerialPortLike;
  try {
    port = await serialApi.requestPort();
    await port.open({ baudRate: params.baudRate ?? 9600 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not open serial scale port";
    params.onStatusChange("ERROR", msg);
    return null;
  }

  let closed = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const decoder = new TextDecoder();
  let lineBuffer = "";

  const handlePortDisconnect = () => {
    closed = true;
    params.onStatusChange("DISCONNECTED", "Weighing scale disconnected. Switched to manual fallback.");
  };
  port.addEventListener?.("disconnect", handlePortDisconnect);

  const pump = async () => {
    if (!port.readable) return;
    reader = port.readable.getReader();
    try {
      while (!closed) {
        const { value, done } = await reader.read();
        if (done) {
          if (!closed) {
            handlePortDisconnect();
          }
          break;
        }
        if (value) {
          lineBuffer += decoder.decode(value, { stream: true });
          const parts = lineBuffer.split(/[\r\n]+/);
          lineBuffer = parts.pop() ?? "";
          for (const rawLine of parts) {
            const parsed = parseProtocolWeightFrame(rawLine, params.protocol);
            if (parsed) {
              params.onSample(parsed);
            }
          }
        }
      }
    } catch {
      if (!closed) {
        handlePortDisconnect();
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore release errors
      }
    }
  };

  params.onStatusChange("CONNECTED", `Serial scale ready (${params.baudRate ?? 9600} baud)`);
  void pump();

  return {
    transport: "SERIAL",
    protocol: params.protocol,
    deviceLabel: `USB/RS-232 (${params.baudRate ?? 9600} baud)`,
    sendZeroCommand: async () => {
      if (!port.writable || closed) return false;
      const writer = port.writable.getWriter();
      try {
        const cmd = params.protocol === "METTLER_SICS" ? "Z\r\n" : "Z";
        await writer.write(new TextEncoder().encode(cmd));
        return true;
      } catch {
        return false;
      } finally {
        writer.releaseLock();
      }
    },
    disconnect: async () => {
      closed = true;
      port.removeEventListener?.("disconnect", handlePortDisconnect);
      try {
        await reader?.cancel();
      } catch {
        // ignore
      }
      try {
        await port.close();
      } catch {
        // ignore
      }
      params.onStatusChange("DISCONNECTED", "Scale disconnected cleanly.");
    },
  };
}

/**
 * Connects to a USB HID Weighing Scale (Usage Page 0x8D) via WebHID API.
 */
export async function connectHidScale(params: {
  onSample: (sample: ScaleWeightSample) => void;
  onStatusChange: (status: ScaleConnectionStatus, message?: string) => void;
}): Promise<ActiveScaleConnection | null> {
  const caps = detectScaleCapabilities();
  if (!caps.hidAvailable) {
    params.onStatusChange(
      "UNAVAILABLE",
      caps.isSecureContext
        ? "WebHID is not supported in this browser. Use manual entry or USB-Serial."
        : "USB HID Scale requires HTTPS or localhost.",
    );
    return null;
  }

  type HidDeviceLike = {
    opened: boolean;
    productName?: string;
    open: () => Promise<void>;
    close: () => Promise<void>;
    addEventListener: (ev: string, cb: (e: unknown) => void) => void;
    removeEventListener: (ev: string, cb: (e: unknown) => void) => void;
  };
  const hidApi = (
    navigator as unknown as {
      hid: {
        requestDevice: (opts: { filters: Array<{ usagePage: number }> }) => Promise<HidDeviceLike[]>;
        addEventListener?: (ev: string, cb: (e: { device?: HidDeviceLike }) => void) => void;
        removeEventListener?: (ev: string, cb: (e: { device?: HidDeviceLike }) => void) => void;
      };
    }
  ).hid;

  params.onStatusChange("CONNECTING", "Select USB HID weighing scale...");
  let device: HidDeviceLike | undefined;
  try {
    const devices = await hidApi.requestDevice({ filters: [{ usagePage: 0x8d }] });
    device = devices[0];
    if (!device) {
      params.onStatusChange("MANUAL_ONLY", "No HID scale selected.");
      return null;
    }
    if (!device.opened) {
      await device.open();
    }
  } catch (err) {
    params.onStatusChange("ERROR", err instanceof Error ? err.message : "HID connection failed");
    return null;
  }

  const onInputReport = (ev: unknown) => {
    const rep = ev as { reportId?: number; data?: DataView };
    if (!rep.data) return;
    const sample = decodeUsbHidScaleReport(rep.reportId ?? 0x02, rep.data);
    if (sample) params.onSample(sample);
  };

  const onDeviceDisconnect = (ev: { device?: HidDeviceLike }) => {
    if (!ev.device || ev.device === device) {
      params.onStatusChange("DISCONNECTED", "USB HID scale disconnected.");
    }
  };

  device.addEventListener("inputreport", onInputReport);
  hidApi.addEventListener?.("disconnect", onDeviceDisconnect);
  params.onStatusChange("CONNECTED", `Connected: ${device.productName ?? "USB HID Scale"}`);

  return {
    transport: "HID",
    protocol: "USB_HID_POS",
    deviceLabel: device.productName ?? "USB HID Scale",
    disconnect: async () => {
      device?.removeEventListener("inputreport", onInputReport);
      hidApi.removeEventListener?.("disconnect", onDeviceDisconnect);
      try {
        await device?.close();
      } catch {
        // ignore
      }
      params.onStatusChange("DISCONNECTED", "HID scale disconnected.");
    },
  };
}

/**
 * Connects to a Bluetooth Low Energy Weight Scale (GATT 0x181D / 0x2A9D).
 */
export async function connectBluetoothScale(params: {
  onSample: (sample: ScaleWeightSample) => void;
  onStatusChange: (status: ScaleConnectionStatus, message?: string) => void;
}): Promise<ActiveScaleConnection | null> {
  const caps = detectScaleCapabilities();
  if (!caps.bluetoothAvailable) {
    params.onStatusChange(
      "UNAVAILABLE",
      caps.isSecureContext
        ? "Web Bluetooth is unavailable in this browser."
        : "Bluetooth scale requires HTTPS or localhost.",
    );
    return null;
  }

  type BleCharacteristicLike = {
    startNotifications: () => Promise<void>;
    stopNotifications?: () => Promise<void>;
    addEventListener: (ev: string, cb: (e: { target?: { value?: DataView } }) => void) => void;
    removeEventListener: (ev: string, cb: (e: { target?: { value?: DataView } }) => void) => void;
  };
  type BleDeviceLike = {
    name?: string;
    gatt?: {
      connected: boolean;
      connect: () => Promise<{
        getPrimaryService: (uuid: number) => Promise<{
          getCharacteristic: (uuid: number) => Promise<BleCharacteristicLike>;
        }>;
      }>;
      disconnect: () => void;
    };
    addEventListener: (ev: string, cb: () => void) => void;
    removeEventListener: (ev: string, cb: () => void) => void;
  };

  const btApi = (
    navigator as unknown as {
      bluetooth: {
        requestDevice: (opts: { filters: Array<{ services: number[] }> }) => Promise<BleDeviceLike>;
      };
    }
  ).bluetooth;

  params.onStatusChange("CONNECTING", "Scanning for Bluetooth weight scale...");
  let device: BleDeviceLike;
  let characteristic: BleCharacteristicLike;
  try {
    device = await btApi.requestDevice({ filters: [{ services: [0x181d] }] });
    const server = await device.gatt?.connect();
    if (!server) throw new Error("GATT server unreachable");
    const service = await server.getPrimaryService(0x181d);
    characteristic = await service.getCharacteristic(0x2a9d);
    await characteristic.startNotifications();
  } catch (err) {
    params.onStatusChange("ERROR", err instanceof Error ? err.message : "Bluetooth scale error");
    return null;
  }

  const onValueChanged = (e: { target?: { value?: DataView } }) => {
    const dv = e.target?.value;
    if (!dv) return;
    const sample = decodeBleWeightMeasurement(dv);
    if (sample) params.onSample(sample);
  };

  const onGattDisconnect = () => {
    params.onStatusChange("DISCONNECTED", "Bluetooth scale disconnected.");
  };

  characteristic.addEventListener("characteristicvaluechanged", onValueChanged);
  device.addEventListener("gattserverdisconnected", onGattDisconnect);
  params.onStatusChange("CONNECTED", `Connected: ${device.name ?? "Bluetooth Scale"}`);

  return {
    transport: "BLUETOOTH",
    protocol: "BLE_WEIGHT_SCALE",
    deviceLabel: device.name ?? "Bluetooth Scale",
    disconnect: async () => {
      characteristic.removeEventListener("characteristicvaluechanged", onValueChanged);
      device.removeEventListener("gattserverdisconnected", onGattDisconnect);
      try {
        await characteristic.stopNotifications?.();
      } catch {
        // ignore
      }
      device.gatt?.disconnect();
      params.onStatusChange("DISCONNECTED", "Bluetooth scale disconnected.");
    },
  };
}
