"use client";

import * as React from "react";
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Delete,
  Scale,
  Unplug,
  Usb,
  Weight,
  X,
} from "lucide-react";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  computeMeasuredSaleLine,
  computeTareAndNetWeight,
  connectBluetoothScale,
  connectHidScale,
  connectSerialScale,
  detectScaleCapabilities,
  type ActiveScaleConnection,
  type ScaleConnectionStatus,
  type ScaleProtocol,
  type ScaleWeightSample,
} from "@/modules/pos/scale-adapter";
import type { QuickEntryProduct } from "@/modules/quick-entry/quick-entry.queries";

interface WeighSellPanelProps {
  products: QuickEntryProduct[];
  selectedProductId: string;
  onSelectProduct?: (productId: string) => void;
  onClose?: () => void;
  onAddMeasuredToBill: (params: {
    product: QuickEntryProduct;
    unitId: string;
    unitSymbol: string;
    conversionFactor: string;
    unitQty: number;
    unitPrice: string;
    netGramsOrMl: number;
    tareGrams: number;
    viaScale: boolean;
  }) => void;
}

const MASS_PRESETS_GRAMS = [
  { label: "100 g", grams: 100 },
  { label: "250 g", grams: 250 },
  { label: "500 g", grams: 500 },
  { label: "750 g", grams: 750 },
  { label: "1 kg", grams: 1000 },
] as const;

const VOLUME_PRESETS_ML = [
  { label: "100 ml", grams: 100 },
  { label: "250 ml", grams: 250 },
  { label: "500 ml", grams: 500 },
  { label: "750 ml", grams: 750 },
  { label: "1 L", grams: 1000 },
] as const;

const TARE_PRESETS_GRAMS = [
  { label: "0 g", grams: 0 },
  { label: "Bag 10 g", grams: 10 },
  { label: "Box 50 g", grams: 50 },
  { label: "Bowl 150 g", grams: 150 },
] as const;

const KEYPAD_KEYS = ["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "BACK"] as const;

export function WeighSellPanel({
  products,
  selectedProductId,
  onClose,
  onAddMeasuredToBill,
}: WeighSellPanelProps) {
  const [showScaleControls, setShowScaleControls] = React.useState(false);

  // Manual weight / keypad state
  const [inputMode, setInputMode] = React.useState<"MANUAL" | "SCALE">("MANUAL");
  const [manualUnit, setManualUnit] = React.useState<"SMALL" | "MACRO">("SMALL"); // SMALL = g/ml, MACRO = kg/L
  const [manualText, setManualText] = React.useState("500");
  const [tareGramsInput, setTareGramsInput] = React.useState("0");

  // Live hardware scale adapter state
  const [protocol, setProtocol] = React.useState<ScaleProtocol>("AUTO");
  const [baudRate, setBaudRate] = React.useState<number>(9600);
  const [scaleStatus, setScaleStatus] = React.useState<ScaleConnectionStatus>("MANUAL_ONLY");
  const [scaleMessage, setScaleMessage] = React.useState<string>(
    "Using manual weight entry. Connect USB-Serial, HID, or Bluetooth scale anytime.",
  );
  const [lastSample, setLastSample] = React.useState<ScaleWeightSample | null>(null);
  const [zeroOffsetGrams, setZeroOffsetGrams] = React.useState<number>(0);
  const connectionRef = React.useRef<ActiveScaleConnection | null>(null);

  React.useEffect(() => {
    return () => {
      void connectionRef.current?.disconnect();
      connectionRef.current = null;
    };
  }, []);

  const activeProduct = React.useMemo(() => {
    return (
      products.find((p) => p.id === selectedProductId) ??
      products.find(
        (p) => p.isLoose || p.measurementType === "MASS" || p.measurementType === "VOLUME",
      ) ??
      products[0] ??
      null
    );
  }, [products, selectedProductId]);

  const isVolume = React.useMemo(() => {
    if (!activeProduct) return false;
    if (activeProduct.measurementType === "VOLUME") return true;
    const sym = activeProduct.baseUnitSymbol.toLowerCase();
    return sym === "l" || sym === "ml" || sym === "ltr";
  }, [activeProduct]);

  const smallUnitLabel = isVolume ? "ml" : "g";
  const macroUnitLabel = isVolume ? "L" : "kg";
  const quickPresets = isVolume ? VOLUME_PRESETS_ML : MASS_PRESETS_GRAMS;

  const saleUnitMeta = React.useMemo(() => {
    if (!activeProduct) return null;
    return (
      activeProduct.units.find((u) => u.unitId === activeProduct.defaultSaleUnitId) ??
      activeProduct.units[0] ??
      null
    );
  }, [activeProduct]);

  const saleUnitPrice = saleUnitMeta?.unitSellingPrice ?? activeProduct?.sellingPrice ?? "0.00";
  const saleUnitSymbol = saleUnitMeta?.symbol ?? activeProduct?.baseUnitSymbol ?? macroUnitLabel;

  // Compute live gross -> tare -> net weight
  const grossGrams = React.useMemo(() => {
    if (inputMode === "SCALE" && lastSample) {
      return lastSample.grossGrams;
    }
    const parsed = Number(manualText);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return manualUnit === "MACRO" ? Math.round(parsed * 1000) : Math.round(parsed);
  }, [inputMode, lastSample, manualText, manualUnit]);

  const tareGrams = React.useMemo(() => {
    const parsed = Number(tareGramsInput);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.round(parsed);
  }, [tareGramsInput]);

  const weightMetrics = React.useMemo(
    () =>
      computeTareAndNetWeight({
        grossGrams,
        zeroOffsetGrams: inputMode === "SCALE" ? zeroOffsetGrams : 0,
        tareGrams,
      }),
    [grossGrams, inputMode, zeroOffsetGrams, tareGrams],
  );

  const measuredLine = React.useMemo(
    () =>
      computeMeasuredSaleLine({
        netGramsOrMl: weightMetrics.netGrams,
        defaultSaleUnitSymbol: saleUnitSymbol,
        defaultSaleUnitPrice: saleUnitPrice,
      }),
    [weightMetrics.netGrams, saleUnitSymbol, saleUnitPrice],
  );

  const isScaleConnected = scaleStatus === "CONNECTED";
  const isScaleBlocked =
    inputMode === "SCALE" &&
    (!isScaleConnected || !lastSample || !lastSample.stable || lastSample.overload || lastSample.underZero);

  const handleScaleSample = React.useCallback((sample: ScaleWeightSample) => {
    setLastSample(sample);
    setInputMode("SCALE");
  }, []);

  const handleScaleStatus = React.useCallback((status: ScaleConnectionStatus, msg?: string) => {
    setScaleStatus(status);
    if (msg) setScaleMessage(msg);
    if (status === "DISCONNECTED" || status === "UNAVAILABLE" || status === "ERROR") {
      setInputMode("MANUAL");
      connectionRef.current = null;
    }
  }, []);

  const handleConnectScale = async (transport: "SERIAL" | "HID" | "BLUETOOTH") => {
    await connectionRef.current?.disconnect();
    connectionRef.current = null;

    const caps = detectScaleCapabilities();
    if (!caps.isSecureContext) {
      setScaleStatus("UNAVAILABLE");
      setScaleMessage(
        "Browser hardware access requires HTTPS or localhost. Use manual weight entry below.",
      );
      setInputMode("MANUAL");
      return;
    }

    let conn: ActiveScaleConnection | null = null;
    if (transport === "SERIAL") {
      conn = await connectSerialScale({
        protocol,
        baudRate,
        onSample: handleScaleSample,
        onStatusChange: handleScaleStatus,
      });
    } else if (transport === "HID") {
      conn = await connectHidScale({
        onSample: handleScaleSample,
        onStatusChange: handleScaleStatus,
      });
    } else {
      conn = await connectBluetoothScale({
        onSample: handleScaleSample,
        onStatusChange: handleScaleStatus,
      });
    }

    if (conn) {
      connectionRef.current = conn;
      setInputMode("SCALE");
    }
  };

  const handleDisconnectScale = async () => {
    await connectionRef.current?.disconnect();
    connectionRef.current = null;
    setScaleStatus("MANUAL_ONLY");
    setScaleMessage("Scale disconnected. Manual entry active.");
    setInputMode("MANUAL");
  };

  const handleZeroScale = async () => {
    if (connectionRef.current?.sendZeroCommand) {
      const sent = await connectionRef.current.sendZeroCommand();
      if (sent) {
        setZeroOffsetGrams(0);
        return;
      }
    }
    if (lastSample) {
      setZeroOffsetGrams(lastSample.grossGrams);
    }
  };

  const handleTareFromCurrentReading = () => {
    if (weightMetrics.grossGrams > 0) {
      setTareGramsInput(String(weightMetrics.grossGrams));
    }
  };

  const handleSelectPreset = (grams: number) => {
    setInputMode("MANUAL");
    setManualUnit("SMALL");
    setManualText(String(grams));
  };

  const handleKeypadPress = (key: (typeof KEYPAD_KEYS)[number]) => {
    setInputMode("MANUAL");
    if (key === "BACK") {
      setManualText((prev) => (prev.length <= 1 ? "0" : prev.slice(0, -1)));
      return;
    }
    if (key === ".") {
      setManualText((prev) => (prev.includes(".") ? prev : `${prev || "0"}.`));
      return;
    }
    setManualText((prev) => {
      if (prev === "0") return key;
      if (prev.length >= 8) return prev;
      return `${prev}${key}`;
    });
  };

  const handleAddMeasured = () => {
    if (!activeProduct || !saleUnitMeta) return;
    if (isScaleBlocked) return;
    if (!weightMetrics.canSell) return;

    const qtyNum = Number(measuredLine.unitQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return;

    onAddMeasuredToBill({
      product: activeProduct,
      unitId: saleUnitMeta.unitId,
      unitSymbol: saleUnitMeta.symbol,
      conversionFactor: saleUnitMeta.factorToBase,
      unitQty: qtyNum,
      unitPrice: measuredLine.unitPrice,
      netGramsOrMl: weightMetrics.netGrams,
      tareGrams: weightMetrics.tareGrams,
      viaScale: inputMode === "SCALE",
    });
  };

  return (
    <div className="space-y-4">
      {/* Manual Weight Entry + Optional Hardware Scale */}
      <Card className="border-[#16B8A6]/40 bg-white">
        <CardContent className="space-y-4 p-4">
          {/* Selected Item Header + Optional Connect Scale Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Weight className="h-4 w-4 text-[#16B8A6]" />
              <span className="text-sm font-bold text-[#172B4D]">
                {activeProduct
                  ? `Add Weight: ${activeProduct.name} (₹${saleUnitPrice}/${saleUnitSymbol})`
                  : "Enter Weight"}
              </span>
              <Badge
                variant="outline"
                className={
                  isScaleConnected
                    ? lastSample?.stable
                      ? "border-emerald-300 bg-emerald-50 text-[10px] text-emerald-700"
                      : "border-amber-300 bg-amber-50 text-[10px] text-amber-800"
                    : "border-slate-300 bg-[#F4F7FA] text-[10px] text-slate-600"
                }
              >
                {isScaleConnected
                  ? lastSample
                    ? lastSample.overload
                      ? "OVERLOAD"
                      : lastSample.stable
                        ? "LIVE · STABLE"
                        : "UNSTABLE — WAIT"
                    : "CONNECTED · WAITING"
                  : scaleStatus === "UNAVAILABLE" || scaleStatus === "ERROR"
                    ? "UNAVAILABLE · MANUAL READY"
                    : "MANUAL ENTRY"}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={showScaleControls || isScaleConnected ? "default" : "outline"}
                onClick={() => setShowScaleControls((v) => !v)}
                className={
                  showScaleControls || isScaleConnected
                    ? "h-8 bg-[#172B4D] text-xs text-white hover:bg-[#172B4D]/90"
                    : "h-8 text-xs text-[#172B4D]"
                }
              >
                <Scale className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                {isScaleConnected ? "Scale Connected" : "Connect Scale"}
              </Button>
              {onClose ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Close weigh panel"
                  onClick={onClose}
                  className="h-8 w-8 p-0 text-slate-500 hover:text-slate-800"
                >
                  <X className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          </div>

          {showScaleControls || isScaleConnected ? (
            <div className="rounded-lg border border-slate-200 bg-[#F4F7FA] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scale className="h-4 w-4 text-[#16B8A6]" />
                  <span className="text-xs font-bold text-[#172B4D]">Hardware Scale</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label="Scale Protocol"
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as ScaleProtocol)}
                    disabled={isScaleConnected}
                    className="h-8 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-[#172B4D]"
                  >
                    <option value="AUTO">Auto Protocol</option>
                    <option value="ESSAE_RS232">Essae / Equinox RS-232</option>
                    <option value="METTLER_SICS">Mettler Toledo SICS</option>
                    <option value="CAS_SERIAL">CAS / Contech Serial</option>
                    <option value="USB_HID_POS">USB HID POS Scale</option>
                    <option value="BLE_WEIGHT_SCALE">Bluetooth Scale</option>
                  </select>
                  <select
                    aria-label="Serial Baud Rate"
                    value={baudRate}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                    disabled={isScaleConnected}
                    className="h-8 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-[#172B4D]"
                  >
                    <option value={9600}>9600 baud</option>
                    <option value={2400}>2400 baud</option>
                    <option value={4800}>4800 baud</option>
                    <option value={19200}>19200 baud</option>
                    <option value={115200}>115200 baud</option>
                  </select>

                  {!isScaleConnected ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleConnectScale("SERIAL")}
                        className="h-8 bg-white text-[11px]"
                      >
                        <Usb className="mr-1 h-3 w-3 text-[#16B8A6]" />
                        Serial / RS-232
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleConnectScale("HID")}
                        className="h-8 bg-white text-[11px]"
                      >
                        HID
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleConnectScale("BLUETOOTH")}
                        className="h-8 bg-white text-[11px]"
                      >
                        <Bluetooth className="mr-1 h-3 w-3 text-[#16B8A6]" />
                        BT
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleZeroScale()}
                        className="h-8 bg-white text-[11px]"
                      >
                        Zero
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleTareFromCurrentReading}
                        className="h-8 bg-white text-[11px]"
                      >
                        Tare Bowl
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => void handleDisconnectScale()}
                        className="h-8 text-[11px]"
                      >
                        <Unplug className="mr-1 h-3 w-3" />
                        Disconnect
                      </Button>
                    </>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                <span>{scaleMessage}</span>
                {isScaleConnected ? (
                  <button
                    type="button"
                    onClick={() => setInputMode(inputMode === "SCALE" ? "MANUAL" : "SCALE")}
                    className="font-semibold text-[#172B4D] underline"
                  >
                    {inputMode === "SCALE" ? "Switch to Manual" : "Use Live Scale"}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Live Gross / Tare / Net & Amount Readout */}
          <div className="grid gap-3 rounded-xl bg-[#172B4D] p-4 text-white sm:grid-cols-3">
            <div>
              <div className="text-[11px] text-slate-300">Gross / Tare</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums">
                {weightMetrics.grossGrams} {smallUnitLabel}{" "}
                <span className="text-amber-300">− {weightMetrics.tareGrams} {smallUnitLabel} tare</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-300">
                Item: {activeProduct ? `${activeProduct.name} (₹${saleUnitPrice}/${saleUnitSymbol})` : "Select product"}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-300">Net Weight</div>
              <div className="mt-0.5 text-2xl font-extrabold tabular-nums text-white">
                {weightMetrics.netGrams} {smallUnitLabel}
              </div>
              <div className="text-xs text-[#16B8A6] tabular-nums">
                = {weightMetrics.netKg.toFixed(3)} {macroUnitLabel}
              </div>
            </div>

            <div className="flex flex-col justify-between sm:text-right">
              <div className="text-[11px] text-slate-300">Bill Amount</div>
              <div className="text-3xl font-extrabold tabular-nums text-[#16B8A6]">
                <MoneyDisplay amount={measuredLine.amount} />
              </div>
              <div className="text-[11px] text-slate-300">
                {measuredLine.unitQty} {saleUnitSymbol} × ₹{measuredLine.unitPrice}
              </div>
            </div>
          </div>

          {weightMetrics.isBelowZero ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Container tare ({weightMetrics.tareGrams} {smallUnitLabel}) is greater than gross weight.
            </div>
          ) : null}

          {isScaleBlocked ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Waiting for a stable weighing scale reading before adding to bill (or tap a manual preset below).
            </div>
          ) : null}

          {/* Container Tare Presets */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F4F7FA] px-3 py-2">
            <span className="text-xs font-semibold text-[#172B4D]">
              Container Tare ({smallUnitLabel}):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {TARE_PRESETS_GRAMS.map((tp) => (
                <Button
                  key={tp.grams}
                  type="button"
                  size="sm"
                  variant={tareGrams === tp.grams ? "default" : "outline"}
                  onClick={() => setTareGramsInput(String(tp.grams))}
                  className={
                    tareGrams === tp.grams
                      ? "h-8 bg-[#172B4D] px-2.5 text-xs text-white"
                      : "h-8 bg-white px-2.5 text-xs text-[#172B4D]"
                  }
                >
                  {tp.label}
                </Button>
              ))}
              <Input
                aria-label="Custom tare grams"
                type="number"
                min="0"
                step="1"
                value={tareGramsInput}
                onChange={(e) => setTareGramsInput(e.target.value)}
                className="h-8 w-20 bg-white text-center text-xs font-bold"
              />
            </div>
          </div>

          {/* Quick Weight Presets + Custom Manual Keypad */}
          <div className="grid gap-4 md:grid-cols-12">
            <div className="space-y-3 md:col-span-7">
              <div>
                <div className="mb-1.5 text-xs font-semibold text-[#172B4D]">
                  Quick Weight Buttons
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {quickPresets.map((preset) => {
                    const active =
                      inputMode === "MANUAL" &&
                      ((manualUnit === "SMALL" && Number(manualText) === preset.grams) ||
                        (manualUnit === "MACRO" && Math.round(Number(manualText) * 1000) === preset.grams));
                    return (
                      <Button
                        key={preset.grams}
                        type="button"
                        variant={active ? "default" : "outline"}
                        onClick={() => handleSelectPreset(preset.grams)}
                        className={
                          active
                            ? "h-12 bg-[#16B8A6] text-sm font-bold text-white hover:bg-[#13a090]"
                            : "h-12 border-slate-300 bg-white text-sm font-bold text-[#172B4D] hover:border-[#16B8A6]"
                        }
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setInputMode("MANUAL");
                      setManualText("");
                    }}
                    className="h-12 border-dashed border-[#172B4D]/40 bg-[#F4F7FA] text-xs font-bold text-[#172B4D]"
                  >
                    Custom
                  </Button>
                </div>
              </div>

              {/* Manual Direct Input + Unit Toggle */}
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Manual weight input"
                  type="number"
                  min="0"
                  step="any"
                  value={manualText}
                  onChange={(e) => {
                    setInputMode("MANUAL");
                    setManualText(e.target.value);
                  }}
                  placeholder={`Enter weight in ${manualUnit === "SMALL" ? smallUnitLabel : macroUnitLabel}`}
                  className="h-12 text-xl font-bold tabular-nums text-[#172B4D]"
                />
                <div className="flex rounded-lg border border-slate-300 bg-[#F4F7FA] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (manualUnit === "MACRO") {
                        const g = Math.round((Number(manualText) || 0) * 1000);
                        setManualText(g > 0 ? String(g) : "0");
                        setManualUnit("SMALL");
                      }
                      setInputMode("MANUAL");
                    }}
                    className={`rounded px-3 py-2 text-xs font-bold ${
                      manualUnit === "SMALL" ? "bg-[#172B4D] text-white" : "text-[#172B4D]"
                    }`}
                  >
                    {smallUnitLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (manualUnit === "SMALL") {
                        const kg = (Number(manualText) || 0) / 1000;
                        setManualText(kg > 0 ? kg.toFixed(3) : "0");
                        setManualUnit("MACRO");
                      }
                      setInputMode("MANUAL");
                    }}
                    className={`rounded px-3 py-2 text-xs font-bold ${
                      manualUnit === "MACRO" ? "bg-[#172B4D] text-white" : "text-[#172B4D]"
                    }`}
                  >
                    {macroUnitLabel}
                  </button>
                </div>
              </div>

              <Button
                type="button"
                disabled={!activeProduct || !weightMetrics.canSell || isScaleBlocked}
                onClick={handleAddMeasured}
                className="h-12 w-full bg-[#16B8A6] text-base font-bold text-white hover:bg-[#13a090]"
              >
                <CheckCircle2 className="mr-2 h-5 w-5" />
                Add {weightMetrics.netGrams} {smallUnitLabel} ({activeProduct?.name ?? "Item"}) to Bill — ₹{measuredLine.amount}
              </Button>
            </div>

            {/* Numeric Keypad */}
            <div className="rounded-xl border border-slate-200 bg-[#F4F7FA] p-2.5 md:col-span-5">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-slate-500">Numeric Keypad</span>
                <button
                  type="button"
                  onClick={() => {
                    setInputMode("MANUAL");
                    setManualText("0");
                  }}
                  className="text-[11px] font-semibold text-rose-600 hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {KEYPAD_KEYS.map((key) => (
                  <Button
                    key={key}
                    type="button"
                    variant="outline"
                    onClick={() => handleKeypadPress(key)}
                    className="h-11 bg-white text-base font-bold text-[#172B4D] hover:border-[#16B8A6]"
                  >
                    {key === "BACK" ? <Delete className="h-4 w-4" /> : key}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
