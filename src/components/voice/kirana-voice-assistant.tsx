"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShoppingCart,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  isSpeechRecognitionSupported,
  speakVoiceResponse,
  startPushToTalkCapture,
  stopSpeaking,
  VOICE_LOCALES,
  type VoiceLocaleOption,
} from "@/modules/voice/recognition";
import type {
  VoiceCandidateProduct,
  VoiceResolutionResponse,
} from "@/modules/voice/resolver";

export interface VoiceHistoryRow {
  id: string;
  locale: string;
  transcript: string;
  confidence: number | null;
  intent: string;
  status: string;
  resolvedSummary: string | null;
  executedEntityType: string | null;
  executedEntityId: string | null;
  spokenResponse: string | null;
  actorName: string;
  createdAt: string;
}

interface SelectedProductOverride {
  productId: string;
  unitId: string;
  name: string;
  sellingPrice: string;
  qty: number;
}

export interface VoiceSampleCommand {
  label: string;
  text: string;
  locale: VoiceLocaleOption;
}

const DEFAULT_SAMPLE_VOICE_COMMANDS: ReadonlyArray<VoiceSampleCommand> = [
  { label: "Cash Sale", text: "2 Maggi cash mein", locale: "hinglish" },
  { label: "Add Item", text: "Ek Amul Gold Milk add karo", locale: "hinglish" },
  { label: "Add Udhaar", text: "Mahesh ke khate mein 100 rupaye jodo", locale: "hinglish" },
  { label: "Udhaar Paid", text: "Mahesh ne 200 rupaye diye", locale: "hinglish" },
  { label: "Electricity Exp.", text: "Aaj 500 rupaye electricity expense", locale: "hinglish" },
  { label: "Today's Sales", text: "Aaj kitni sale hui?", locale: "hi-IN" },
];

const emptySubscribe = () => () => {};

export function KiranaVoiceAssistant({
  mode = "workspace",
  initialHistory = [],
  sampleCommands,
  onAddItemsToPosCart,
}: {
  mode?: "workspace" | "pos";
  initialHistory?: VoiceHistoryRow[];
  sampleCommands?: ReadonlyArray<VoiceSampleCommand>;
  onAddItemsToPosCart?: (
    items: Array<{ productId: string; unitId: string; qty: number }>,
    customerId?: string | null,
  ) => void;
}) {
  const { toast } = useToast();
  const router = useRouter();

  const [locale, setLocale] = React.useState<VoiceLocaleOption>("hinglish");
  const speechSupported = React.useSyncExternalStore(
    emptySubscribe,
    isSpeechRecognitionSupported,
    () => false,
  );
  const [listening, setListening] = React.useState(false);
  const [ttsEnabled, setTtsEnabled] = React.useState(true);
  const [transcriptInput, setTranscriptInput] = React.useState("");
  const [interimText, setInterimText] = React.useState("");
  const [lastConfidence, setLastConfidence] = React.useState<number | null>(null);

  const [interpreting, setInterpreting] = React.useState(false);
  const [executing, setExecuting] = React.useState(false);
  const [resolution, setResolution] = React.useState<VoiceResolutionResponse | null>(null);
  const [itemSelections, setItemSelections] = React.useState<
    Record<number, SelectedProductOverride>
  >({});
  const [skippedIndices, setSkippedIndices] = React.useState<Record<number, boolean>>({});
  const [customerOverrideId, setCustomerOverrideId] = React.useState<string>("");
  const [paymentOverride, setPaymentOverride] = React.useState<
    "CASH" | "UPI" | "CARD" | "UDHAAR" | ""
  >("");
  const [lastExecuted, setLastExecuted] = React.useState<{
    voiceLogId: string;
    summary: string;
    entityType: string | null;
    entityId: string | null;
    canUndo: boolean;
  } | null>(null);

  const [history, setHistory] = React.useState<VoiceHistoryRow[]>(initialHistory);
  const activeCaptureRef = React.useRef<{ stop: () => void; abort: () => void } | null>(null);

  const refreshHistory = React.useCallback(async () => {
    try {
      const res = await fetch("/api/v1/voice/history?limit=25", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.ok && Array.isArray(json.data)) {
        setHistory(json.data as VoiceHistoryRow[]);
      }
    } catch {
      // ignore offline history refresh error
    }
  }, []);

  const interpretTranscript = React.useCallback(
    async (text: string, confidence: number | null = null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setInterpreting(true);
      setLastExecuted(null);

      try {
        const res = await fetch("/api/v1/voice/interpret", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: trimmed,
            locale,
            recognitionConfidence: confidence,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          toast({
            title: "Voice interpretation failed",
            description: json?.error?.message || "Could not interpret voice command",
            variant: "destructive",
          });
          return;
        }

        const data = json.data as VoiceResolutionResponse;
        setResolution(data);
        setSkippedIndices({});
        setCustomerOverrideId(data.resolvedCustomer?.id ?? "");
        setPaymentOverride(
          data.parsed.paymentMode ? (data.parsed.paymentMode as "CASH" | "UPI" | "CARD" | "UDHAAR") : "",
        );

        const initialSel: Record<number, SelectedProductOverride> = {};
        data.resolvedItems.forEach((ri, idx) => {
          const picked: VoiceCandidateProduct | null = ri.resolved ?? ri.candidates[0] ?? null;
          if (picked) {
            initialSel[idx] = {
              productId: picked.id,
              unitId: picked.unitId,
              name: picked.name,
              sellingPrice: picked.sellingPrice,
              qty: picked.resolvedQty ?? ri.qty,
            };
          }
        });
        setItemSelections(initialSel);

        if (ttsEnabled && data.spokenResponse) {
          speakVoiceResponse(data.spokenResponse, locale);
        }
        await refreshHistory();
      } finally {
        setInterpreting(false);
      }
    },
    [locale, refreshHistory, toast, ttsEnabled],
  );

  const handleTogglePushToTalk = () => {
    if (listening) {
      activeCaptureRef.current?.stop();
      setListening(false);
      return;
    }
    setInterimText("");
    setLastConfidence(null);
    setListening(true);

    const handle = startPushToTalkCapture({
      locale,
      onInterim: (txt) => setInterimText(txt),
      onFinal: (result) => {
        setListening(false);
        setInterimText("");
        setTranscriptInput(result.transcript);
        setLastConfidence(result.confidence);
        void interpretTranscript(result.transcript, result.confidence);
      },
      onError: (msg) => {
        setListening(false);
        setInterimText("");
        toast({ title: "Microphone Notice", description: msg, variant: "destructive" });
      },
      onEnd: () => {
        setListening(false);
      },
    });

    if (!handle) {
      setListening(false);
    } else {
      activeCaptureRef.current = handle;
    }
  };

  const handleConfirmExecute = async () => {
    if (!resolution) return;

    // In POS mode for ADD_TO_CART (or when operator clicks Add to POS Cart directly)
    const selectedLineItems = Object.values(itemSelections);

    setExecuting(true);
    try {
      const intentToSend =
        resolution.intent === "ADD_TO_CART" ? "CREATE_SALE" : resolution.intent;

      const res = await fetch("/api/v1/voice/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": resolution.voiceLogId,
        },
        body: JSON.stringify({
          voiceLogId: resolution.voiceLogId,
          action: "CONFIRM",
          intentOverride: intentToSend,
          items:
            selectedLineItems.length > 0
              ? selectedLineItems.map((it) => ({
                  productId: it.productId,
                  unitId: it.unitId,
                  unitQty: it.qty,
                }))
              : undefined,
          paymentMode: paymentOverride || undefined,
          customerId: customerOverrideId || resolution.resolvedCustomer?.id || null,
          supplierId: resolution.resolvedSupplier?.id ?? null,
          expenseCategoryId: resolution.resolvedExpenseCategory?.id ?? null,
          amount: resolution.parsed.amount ?? undefined,
          stockDirection: resolution.parsed.stockDirection ?? undefined,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Transaction blocked by validation",
          description: json?.error?.message || "Clarify details before retrying",
          variant: "destructive",
        });
        return;
      }

      const exec = json.data as {
        voiceLogId: string;
        summary: string;
        spokenResponse: string;
        executedEntityType: string | null;
        executedEntityId: string | null;
        canUndo: boolean;
      };

      setLastExecuted({
        voiceLogId: exec.voiceLogId,
        summary: exec.summary,
        entityType: exec.executedEntityType,
        entityId: exec.executedEntityId,
        canUndo: exec.canUndo,
      });
      setResolution(null);
      if (ttsEnabled && exec.spokenResponse) {
        speakVoiceResponse(exec.spokenResponse, locale);
      }
      toast({ title: "Voice Transaction Completed", description: exec.summary });
      await refreshHistory();
      router.refresh();
    } finally {
      setExecuting(false);
    }
  };

  const handleHistoryAction = async (voiceLogId: string, action: "CONFIRM" | "CANCEL") => {
    setExecuting(true);
    try {
      const res = await fetch("/api/v1/voice/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": action === "CONFIRM" ? voiceLogId : `cancel-${voiceLogId}`,
        },
        body: JSON.stringify({ voiceLogId, action }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: action === "CONFIRM" ? "Could not save item" : "Could not cancel",
          description: json?.error?.message || "Please try opening and checking again.",
          variant: "destructive",
        });
        return;
      }

      if (action === "CONFIRM") {
        const exec = json.data as {
          voiceLogId: string;
          summary: string;
          spokenResponse: string;
          executedEntityType: string | null;
          executedEntityId: string | null;
          canUndo: boolean;
        };
        setLastExecuted({
          voiceLogId: exec.voiceLogId,
          summary: exec.summary,
          entityType: exec.executedEntityType,
          entityId: exec.executedEntityId,
          canUndo: exec.canUndo,
        });
        if (ttsEnabled && exec.spokenResponse) {
          speakVoiceResponse(exec.spokenResponse, locale);
        }
        toast({ title: "Saved!", description: exec.summary });
      } else {
        toast({ title: "Cancelled" });
      }

      if (resolution?.voiceLogId === voiceLogId) {
        setResolution(null);
      }
      await refreshHistory();
      router.refresh();
    } finally {
      setExecuting(false);
    }
  };

  const handleCancelPending = async () => {
    if (!resolution) return;
    await fetch("/api/v1/voice/confirm", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `cancel-${resolution.voiceLogId}`,
      },
      body: JSON.stringify({ voiceLogId: resolution.voiceLogId, action: "CANCEL" }),
    });
    setResolution(null);
    await refreshHistory();
    toast({ title: "Voice command cancelled" });
  };

  const handleUndoVoiceTransaction = async (voiceLogId: string) => {
    setExecuting(true);
    try {
      const res = await fetch("/api/v1/voice/history", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ voiceLogId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Undo failed",
          description: json?.error?.message || "Could not reverse voice transaction",
          variant: "destructive",
        });
        return;
      }
      if (ttsEnabled && json.data?.spokenResponse) {
        speakVoiceResponse(json.data.spokenResponse, locale);
      }
      setLastExecuted(null);
      toast({ title: "Reversed cleanly", description: json.data?.spokenResponse });
      await refreshHistory();
      router.refresh();
    } finally {
      setExecuting(false);
    }
  };

  const selectedList = Object.values(itemSelections);

  return (
    <div className="space-y-4">
      <Card className="border-[#16B8A6]/40 bg-white shadow-xs">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border bg-[#172B4D] py-3 text-white rounded-t-lg">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#16B8A6] text-white">
              <Mic className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-sm font-bold text-white">
                Speak to Enter (Voice)
              </CardTitle>
              <p className="text-[11px] text-white/75">
                Hindi · Hinglish · English · Marathi — Always asks you before saving
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as VoiceLocaleOption)}
              aria-label="Voice Language"
              className="h-8 rounded-md border border-white/20 bg-white/10 px-2 text-xs text-white"
            >
              {VOICE_LOCALES.map((l) => (
                <option key={l.code} value={l.code} className="text-navy">
                  {l.label}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                if (ttsEnabled) stopSpeaking();
                setTtsEnabled((v) => !v);
              }}
              className="h-8 text-white hover:bg-white/10 hover:text-white"
              title="Toggle spoken confirmation audio"
            >
              {ttsEnabled ? (
                <Volume2 className="h-4 w-4 text-[#16B8A6]" />
              ) : (
                <VolumeX className="h-4 w-4 text-white/60" />
              )}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void interpretTranscript(transcriptInput, null);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <Button
              type="button"
              onClick={handleTogglePushToTalk}
              disabled={!speechSupported}
              className={
                listening
                  ? "bg-destructive text-white hover:bg-destructive/90 animate-pulse"
                  : "bg-[#16B8A6] text-white hover:bg-[#13a090]"
              }
            >
              {listening ? (
                <>
                  <MicOff className="mr-1.5 h-4 w-4" />
                  Stop
                </>
              ) : (
                <>
                  <Mic className="mr-1.5 h-4 w-4" />
                  Tap &amp; Speak
                </>
              )}
            </Button>

            <Input
              value={interimText || transcriptInput}
              onChange={(e) => setTranscriptInput(e.target.value)}
              placeholder={
                VOICE_LOCALES.find((l) => l.code === locale)?.sample ||
                "Speak or type e.g. Do ten wale chips add karo..."
              }
              className="min-w-[220px] flex-1"
            />

            <Button
              type="submit"
              disabled={interpreting || !transcriptInput.trim()}
              className="bg-[#172B4D] text-white hover:bg-[#10203b]"
            >
              <Send className="mr-1.5 h-4 w-4" />
              {interpreting ? "Checking..." : "Check"}
            </Button>
          </form>

          {!speechSupported ? (
            <p className="text-[11px] text-muted-foreground">
              Browser Web Speech microphone API is unavailable in this environment — type or click a voice phrase below to test full parsing &amp; execution.
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Try:</span>
            {(sampleCommands && sampleCommands.length > 0
              ? sampleCommands
              : DEFAULT_SAMPLE_VOICE_COMMANDS
            ).map((cmd) => (
              <button
                key={cmd.text}
                type="button"
                onClick={() => {
                  setTranscriptInput(cmd.text);
                  void interpretTranscript(cmd.text, null);
                }}
                className="rounded-full border border-border bg-[#F4F7FA] px-2.5 py-0.5 text-[11px] text-navy hover:border-[#16B8A6] hover:bg-[#16B8A6]/10"
              >
                {cmd.label}
              </button>
            ))}
            {lastConfidence !== null ? (
              <span className="ml-auto text-[11px] text-muted-foreground">
                Speech confidence: {Math.round(lastConfidence * 100)}%
              </span>
            ) : null}
          </div>

          {/* Pending Resolution / Clarification / Read-Only Output Card */}
          {resolution ? (
            <div
              className={`space-y-3 rounded-lg border p-3.5 text-xs ${
                resolution.status === "NEEDS_CLARIFICATION" ||
                resolution.status === "LOW_CONFIDENCE"
                  ? "border-amber-300 bg-amber-50/60"
                  : resolution.status === "EXECUTED"
                    ? "border-emerald-300 bg-emerald-50/50"
                    : "border-[#16B8A6]/50 bg-[#F4F7FA]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-navy">{resolution.summaryTitle}</div>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline">{resolution.intent}</Badge>
                  <Badge
                    variant={
                      resolution.status === "NEEDS_CLARIFICATION" ||
                      resolution.status === "LOW_CONFIDENCE"
                        ? "destructive"
                        : "secondary"
                    }
                  >
                    {resolution.status}
                  </Badge>
                </div>
              </div>

              {resolution.clarificationPrompt ? (
                <div className="flex items-start gap-2 rounded bg-white p-2.5 text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>{resolution.clarificationPrompt}</span>
                </div>
              ) : null}

              {/* Read-Only Query Spoken Result */}
              {resolution.status === "EXECUTED" && resolution.spokenResponse ? (
                <div className="rounded bg-white p-3 text-sm font-medium text-navy">
                  {resolution.spokenResponse}
                </div>
              ) : null}

              {/* Ambiguous or Unmatched Product Disambiguation Selector (Always DB prices!) */}
              {resolution.resolvedItems.length > 0 ? (
                <div className="space-y-2">
                  {resolution.resolvedItems.map((ri, idx) => {
                    if (skippedIndices[idx]) return null;
                    const optionList =
                      ri.candidates.length > 0
                        ? ri.candidates
                        : (resolution.catalogFallback ?? []);
                    return (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 rounded bg-white p-2.5 border border-border"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-navy">
                            {ri.qty}
                            {ri.unitHint ? ` ${ri.unitHint}` : "×"} &ldquo;{ri.searchQuery}&rdquo;
                          </span>
                          {ri.priceHint ? (
                            <span className="text-[11px] text-[#16B8A6]">
                              (₹{ri.priceHint} hint)
                            </span>
                          ) : null}
                          {itemSelections[idx] ? (
                            <Badge variant="secondary" className="text-[10px]">
                              Matched
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {optionList.length > 0 ? (
                            <select
                              value={itemSelections[idx]?.productId ?? ""}
                              onChange={(e) => {
                                const chosen = optionList.find((c) => c.id === e.target.value);
                                if (chosen) {
                                  setItemSelections((prev) => ({
                                    ...prev,
                                    [idx]: {
                                      productId: chosen.id,
                                      unitId: chosen.unitId,
                                      name: chosen.name,
                                      sellingPrice: chosen.sellingPrice,
                                      qty: chosen.resolvedQty ?? ri.qty,
                                    },
                                  }));
                                } else {
                                  setItemSelections((prev) => {
                                    const next = { ...prev };
                                    delete next[idx];
                                    return next;
                                  });
                                }
                              }}
                              className="h-8 rounded border border-input bg-card px-2 text-xs text-navy"
                            >
                              {ri.candidates.length === 0 ? (
                                <option value="">-- Select Item Manually --</option>
                              ) : null}
                              {optionList.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} — ₹{c.sellingPrice}/{c.unitSymbol} (Stock: {c.onHandQty})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-destructive">No active items in shop</span>
                          )}

                          {resolution.resolvedItems.length > 1 ? (
                            <button
                              type="button"
                              aria-label={`Skip ${ri.searchQuery}`}
                              title="Remove this line"
                              onClick={() => {
                                setSkippedIndices((prev) => ({ ...prev, [idx]: true }));
                                setItemSelections((prev) => {
                                  const next = { ...prev };
                                  delete next[idx];
                                  return next;
                                });
                              }}
                              className="rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            >
                              ✕
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Ambiguous Customer Selector */}
              {resolution.customerCandidates.length > 1 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white p-2.5 border border-border">
                  <span className="font-medium text-navy">Confirm Customer:</span>
                  <select
                    value={customerOverrideId}
                    onChange={(e) => setCustomerOverrideId(e.target.value)}
                    className="h-8 rounded border border-input bg-card px-2 text-xs text-navy"
                  >
                    <option value="">-- Choose Customer --</option>
                    {resolution.customerCandidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone || "No phone"}) — Bal ₹{c.currentBalance}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {/* Confirmation Action Buttons */}
              {resolution.status !== "EXECUTED" && resolution.status !== "LOW_CONFIDENCE" ? (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <Button type="button" size="sm" variant="outline" onClick={handleCancelPending}>
                    <XCircle className="mr-1 h-3.5 w-3.5" />
                    Cancel
                  </Button>

                  {onAddItemsToPosCart &&
                  selectedList.length > 0 &&
                  (resolution.intent === "ADD_TO_CART" || resolution.intent === "CREATE_SALE") ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onAddItemsToPosCart(
                          selectedList.map((it) => ({
                            productId: it.productId,
                            unitId: it.unitId,
                            qty: it.qty,
                          })),
                          customerOverrideId || resolution.resolvedCustomer?.id || null,
                        );
                        setResolution(null);
                      }}
                      className="border-[#16B8A6] text-navy"
                    >
                      <ShoppingCart className="mr-1 h-3.5 w-3.5 text-[#16B8A6]" />
                      Add to POS Cart
                    </Button>
                  ) : null}

                  {(resolution.status === "AWAITING_CONFIRMATION" ||
                    (resolution.status === "NEEDS_CLARIFICATION" &&
                      selectedList.length > 0 &&
                      resolution.resolvedItems.every(
                        (_, i) => skippedIndices[i] || Boolean(itemSelections[i]),
                      ))) ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={executing}
                      onClick={() => void handleConfirmExecute()}
                      className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      {executing ? "Saving..." : "Yes, Save It"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Last Executed Banner with 1-Click Undo */}
          {lastExecuted ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50/70 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span className="font-semibold text-navy">{lastExecuted.summary}</span>
                {lastExecuted.entityType === "SALE" && lastExecuted.entityId ? (
                  <Link
                    href={`/sales/${lastExecuted.entityId}`}
                    className="font-medium text-[#16B8A6] hover:underline"
                  >
                    Open Receipt
                  </Link>
                ) : null}
              </div>
              {lastExecuted.canUndo ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={executing}
                  onClick={() => void handleUndoVoiceTransaction(lastExecuted.voiceLogId)}
                  className="h-7 border-destructive/40 text-destructive"
                >
                  <RotateCcw className="mr-1 h-3 w-3" />
                  Undo Last
                </Button>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Voice Command Audit History Table (Shown in full /voice workspace) */}
      {mode === "workspace" ? (
        <Card className="bg-white">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border py-3">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <History className="h-4 w-4 text-[#16B8A6]" />
              Recent Voice Entries ({history.length})
            </CardTitle>
            <Button type="button" size="sm" variant="outline" onClick={() => void refreshHistory()}>
              Refresh
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {history.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                Nothing spoken yet. Tap &ldquo;Tap &amp; Speak&rdquo; or click an example above.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>What You Said</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Details</TableHead>
                      <TableHead>Staff</TableHead>
                      <TableHead>Time</TableHead>
                      <TableHead className="text-right">Quick Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.map((h) => (
                      <TableRow key={h.id}>
                        <TableCell className="max-w-xs text-xs font-medium text-navy">
                          &ldquo;{h.transcript}&rdquo;
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {h.intent}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              h.status === "EXECUTED"
                                ? "secondary"
                                : h.status === "NEEDS_CLARIFICATION" || h.status === "LOW_CONFIDENCE"
                                  ? "destructive"
                                  : "outline"
                            }
                            className="text-[10px]"
                          >
                            {h.status === "AWAITING_CONFIRMATION"
                              ? "Waiting Confirm"
                              : h.status === "NEEDS_CLARIFICATION"
                                ? "Needs Item Pick"
                                : h.status === "EXECUTED"
                                  ? "Saved"
                                  : h.status === "CANCELLED"
                                    ? "Cancelled"
                                    : h.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {h.resolvedSummary || h.spokenResponse || "—"}
                        </TableCell>
                        <TableCell className="text-xs">{h.actorName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(h.createdAt).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZone: "Asia/Kolkata",
                          })}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {h.status === "AWAITING_CONFIRMATION" ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={executing}
                                  onClick={() => void handleHistoryAction(h.id, "CONFIRM")}
                                  className="h-7 bg-[#16B8A6] px-2.5 text-[11px] font-semibold text-white hover:bg-[#13a090]"
                                >
                                  <CheckCircle2 className="mr-1 h-3 w-3" />
                                  Confirm
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={executing}
                                  onClick={() => void handleHistoryAction(h.id, "CANCEL")}
                                  className="h-7 px-2 text-[11px]"
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : h.status === "NEEDS_CLARIFICATION" ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={executing || interpreting}
                                  onClick={() => {
                                    setTranscriptInput(h.transcript);
                                    void interpretTranscript(h.transcript, null);
                                  }}
                                  className="h-7 border-[#16B8A6]/50 px-2 text-[11px] text-navy"
                                >
                                  Pick Item
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={executing}
                                  onClick={() => void handleHistoryAction(h.id, "CANCEL")}
                                  className="h-7 px-2 text-[11px] text-muted-foreground"
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : h.status === "EXECUTED" &&
                              h.executedEntityId &&
                              (h.executedEntityType === "SALE" ||
                                h.executedEntityType === "EXPENSE") ? (
                              <>
                                {h.executedEntityType === "SALE" ? (
                                  <Link
                                    href={`/sales/${h.executedEntityId}`}
                                    className="text-[11px] font-medium text-[#16B8A6] hover:underline"
                                  >
                                    Receipt
                                  </Link>
                                ) : null}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={executing}
                                  onClick={() => void handleUndoVoiceTransaction(h.id)}
                                  className="h-7 border-destructive/40 px-2 text-[11px] text-destructive"
                                >
                                  Undo
                                </Button>
                              </>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
