import { describe, expect, it } from "vitest";
import { assertCompatibleUnitDomainConversion } from "@/modules/catalog/units";
import {
  computeMeasuredSaleLine,
  computeTareAndNetWeight,
  connectSerialScale,
  decodeBleWeightMeasurement,
  decodeUsbHidScaleReport,
  detectScaleCapabilities,
  parseProtocolWeightFrame,
} from "@/modules/pos/scale-adapter";

describe("Modular Weighing Scale Adapter & Loose Weight Math", () => {
  it("parses Essae/Equinox, CAS, and Mettler-Toledo SICS stable, unstable, zero, under-zero, and overload frames", () => {
    const essaeStable = parseProtocolWeightFrame("ST,GS,+  0.750 kg", "ESSAE_RS232", 1000);
    expect(essaeStable).toMatchObject({
      grossKg: 0.75,
      grossGrams: 750,
      stable: true,
      zero: false,
      overload: false,
    });

    const essaeUnstable = parseProtocolWeightFrame("US,GS,+  0.750 kg", "ESSAE_RS232", 1001);
    expect(essaeUnstable?.stable).toBe(false);
    expect(essaeUnstable?.grossGrams).toBe(750);

    const sicsStable = parseProtocolWeightFrame("S S     1.250 kg", "AUTO", 1002);
    expect(sicsStable).toMatchObject({
      protocolMatched: "METTLER_SICS",
      grossGrams: 1250,
      stable: true,
    });

    const sicsUnstable = parseProtocolWeightFrame("S D     1.250 kg", "AUTO", 1003);
    expect(sicsUnstable?.stable).toBe(false);

    const sicsOverload = parseProtocolWeightFrame("S I", "AUTO", 1004);
    expect(sicsOverload?.overload).toBe(true);
    expect(sicsOverload?.stable).toBe(false);

    const casGrams = parseProtocolWeightFrame("WT: 500 g", "AUTO", 1005);
    expect(casGrams).toMatchObject({
      protocolMatched: "CAS_SERIAL",
      grossKg: 0.5,
      grossGrams: 500,
      stable: true,
    });

    const underZero = parseProtocolWeightFrame("ST,GS,-  0.025 kg", "AUTO", 1006);
    expect(underZero?.underZero).toBe(true);
    expect(underZero?.stable).toBe(false);
  });

  it("decodes USB HID POS (Usage Page 0x8D) and Bluetooth GATT (0x2A9D) binary weight reports", () => {
    // USB HID: reportId=0x02, status=0x04 (stable), unit=0x02 (g), exp=0, weight=750 (0x02EE LE)
    const hidBuf = new Uint8Array([0x04, 0x02, 0x00, 0xee, 0x02]);
    const hidStable = decodeUsbHidScaleReport(0x02, new DataView(hidBuf.buffer), 2000);
    expect(hidStable).toMatchObject({
      grossGrams: 750,
      grossKg: 0.75,
      stable: true,
      overload: false,
      protocolMatched: "USB_HID_POS",
    });

    // USB HID in-motion (0x03) with kg unit (0x03) and exp=-3 (0xFD = -3 signed int8)
    const hidMovingBuf = new Uint8Array([0x03, 0x03, 0xfd, 0xd0, 0x07]); // 2000 * 10^-3 = 2.000 kg
    const hidMoving = decodeUsbHidScaleReport(0x02, new DataView(hidMovingBuf.buffer), 2001);
    expect(hidMoving?.stable).toBe(false);
    expect(hidMoving?.grossGrams).toBe(2000);

    // USB HID overload (0x06)
    const hidOverBuf = new Uint8Array([0x06, 0x02, 0x00, 0x00, 0x00]);
    expect(decodeUsbHidScaleReport(0x02, new DataView(hidOverBuf.buffer))?.overload).toBe(true);

    // Bluetooth GATT 0x2A9D: flags=0x00 (SI 0.005kg), raw=150 -> 0.750 kg = 750 g
    const bleBuf = new Uint8Array([0x00, 0x96, 0x00]);
    const bleSample = decodeBleWeightMeasurement(new DataView(bleBuf.buffer), 3000);
    expect(bleSample).toMatchObject({
      grossGrams: 750,
      grossKg: 0.75,
      stable: true,
      protocolMatched: "BLE_WEIGHT_SCALE",
    });

    // Bluetooth unsuccessful (0xFFFF) -> unstable
    const bleFailBuf = new Uint8Array([0x00, 0xff, 0xff]);
    expect(decodeBleWeightMeasurement(new DataView(bleFailBuf.buffer))?.stable).toBe(false);
  });

  it("handles scale unavailability gracefully without throwing", async () => {
    const caps = detectScaleCapabilities();
    expect(caps.serialAvailable).toBe(false);

    const statuses: string[] = [];
    const conn = await connectSerialScale({
      protocol: "AUTO",
      onSample: () => {},
      onStatusChange: (s) => statuses.push(s),
    });
    expect(conn).toBeNull();
    expect(statuses).toContain("UNAVAILABLE");
  });

  it("calculates gross, zero offset, container tare, net weight, and guards negative weight", () => {
    const result = computeTareAndNetWeight({
      grossGrams: 900,
      zeroOffsetGrams: 0,
      tareGrams: 150, // steel bowl
    });
    expect(result).toMatchObject({
      grossGrams: 900,
      tareGrams: 150,
      netGrams: 750,
      netKg: 0.75,
      isBelowZero: false,
      canSell: true,
    });

    const belowZero = computeTareAndNetWeight({
      grossGrams: 100,
      tareGrams: 150,
    });
    expect(belowZero.isBelowZero).toBe(true);
    expect(belowZero.netGrams).toBe(0);
    expect(belowZero.canSell).toBe(false);
  });

  it("computes decimal-safe monetary amounts without per-gram rounding drift", () => {
    // 750 g @ ₹140/kg = ₹105.00
    expect(
      computeMeasuredSaleLine({
        netGramsOrMl: 750,
        defaultSaleUnitSymbol: "kg",
        defaultSaleUnitPrice: "140.00",
      }),
    ).toEqual({
      unitQty: "0.750",
      unitPrice: "140.00",
      amount: "105.00",
    });

    // 750 g @ ₹145/kg = ₹108.75 (0.145/g would drift to ₹112.50 if rounded to 2 decimals per gram)
    expect(
      computeMeasuredSaleLine({
        netGramsOrMl: 750,
        defaultSaleUnitSymbol: "kg",
        defaultSaleUnitPrice: "145.00",
      }),
    ).toEqual({
      unitQty: "0.750",
      unitPrice: "145.00",
      amount: "108.75",
    });

    // 250 ml @ ₹99/L = ₹24.75
    expect(
      computeMeasuredSaleLine({
        netGramsOrMl: 250,
        defaultSaleUnitSymbol: "L",
        defaultSaleUnitPrice: "99.00",
      }),
    ).toEqual({
      unitQty: "0.250",
      unitPrice: "99.00",
      amount: "24.75",
    });
  });

  it("blocks silent Mass <-> Volume unit mixing unless explicit conversion is enabled", () => {
    const units = [
      { id: "1", code: "kg", symbol: "kg", measurementType: "MASS" as const },
      { id: "2", code: "L", symbol: "L", measurementType: "VOLUME" as const },
    ];
    expect(() =>
      assertCompatibleUnitDomainConversion({ units, allowMixedDomainConversion: false }),
    ).toThrow(/Cannot mix mass \(kg\/g\) and volume \(L\/ml\)/i);

    expect(() =>
      assertCompatibleUnitDomainConversion({ units, allowMixedDomainConversion: true }),
    ).not.toThrow();
  });
});
