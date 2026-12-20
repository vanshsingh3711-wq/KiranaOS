"use client";

import * as React from "react";
import { CheckCircle2, ExternalLink, MessageCircle, RefreshCw, AlertCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import type { WhatsAppConfigStatus, WhatsAppOutboxDto } from "@/modules/whatsapp/whatsapp.service";

const TYPE_LABELS: Record<WhatsAppOutboxDto["messageType"], string> = {
  BILL_SHARE: "Bill Share",
  PAYMENT_RECEIPT: "Payment Receipt",
  UDHAAR_REMINDER: "Udhaar Reminder",
  PASSBOOK_LINK: "Khata Link",
  ORDER_UPDATE: "Order Update",
};

export function WhatsAppOutboxCard({
  initialEntries,
  configStatus,
}: {
  initialEntries: WhatsAppOutboxDto[];
  configStatus: WhatsAppConfigStatus;
}) {
  const { toast } = useToast();
  const [entries, setEntries] = React.useState<WhatsAppOutboxDto[]>(initialEntries);
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const res = await fetch("/api/v1/whatsapp/outbox?limit=15", { cache: "no-store" });
      const json = (await res.json()) as { ok: boolean; data?: WhatsAppOutboxDto[] };
      if (res.ok && json.ok && Array.isArray(json.data)) {
        setEntries(json.data);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRetry(id: string) {
    setRetryingId(id);
    try {
      const res = await fetch(`/api/v1/whatsapp/outbox/${id}/retry`, { method: "POST" });
      const json = (await res.json()) as {
        ok: boolean;
        data?: WhatsAppOutboxDto;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        toast({
          title: "Retry failed",
          description: json.error?.message ?? "Could not retry WhatsApp delivery",
          variant: "destructive",
        });
        return;
      }

      setEntries((prev) => prev.map((row) => (row.id === id ? json.data! : row)));
      toast({
        title:
          json.data.status === "SENT_API"
            ? "Sent on WhatsApp"
            : json.data.status === "FAILED"
              ? "Delivery still failing"
              : "WhatsApp link ready",
        description:
          json.data.status === "SENT_API"
            ? `Delivered to +${json.data.recipientPhone}.`
            : json.data.errorMessage || "Open WhatsApp link to send manually.",
        variant: json.data.status === "FAILED" ? "destructive" : "default",
      });
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-navy">
            <MessageCircle className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>WhatsApp Delivery Outbox</span>
          </CardTitle>
          <CardDescription>
            {configStatus.mode === "meta"
              ? "Official Meta WhatsApp Cloud API is active — messages send automatically in the background."
              : configStatus.mode === "webhook"
                ? "Live WhatsApp webhook relay is active — messages send automatically in the background."
                : "Manual link mode (wa.me). Configure WHATSAPP_API_URL & WHATSAPP_API_TOKEN on the server for silent auto-sending."}
          </CardDescription>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Badge
            variant={configStatus.configured ? "default" : "secondary"}
            className="whitespace-nowrap"
          >
            {configStatus.mode === "meta"
              ? "Meta Cloud API"
              : configStatus.mode === "webhook"
                ? "Webhook Connected"
                : "wa.me Link Mode"}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardContent>
        {entries.length === 0 ? (
          <p className="rounded-md border border-dashed border-border bg-background px-4 py-6 text-center text-sm text-muted-foreground">
            No WhatsApp bills or receipts logged yet.
          </p>
        ) : (
          <div className="space-y-3">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-navy">
                      {entry.customer?.name || `+${entry.recipientPhone}`}
                    </span>
                    <Badge variant="outline" className="text-[11px]">
                      {TYPE_LABELS[entry.messageType]}
                    </Badge>
                    {entry.status === "SENT_API" ? (
                      <Badge className="gap-1 bg-emerald-600 text-white hover:bg-emerald-600">
                        <CheckCircle2 className="h-3 w-3" />
                        Sent via API
                      </Badge>
                    ) : entry.status === "FAILED" ? (
                      <Badge variant="destructive" className="gap-1">
                        <AlertCircle className="h-3 w-3" />
                        Failed
                      </Badge>
                    ) : (
                      <Badge variant="secondary">Link Ready</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    +{entry.recipientPhone}
                    {entry.sale?.invoiceNumber ? ` · ${entry.sale.invoiceNumber}` : ""}
                    {" · "}
                    {new Date(entry.createdAt).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                  {entry.errorMessage ? (
                    <p className="text-xs text-red-600">{entry.errorMessage}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {entry.status !== "SENT_API" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={retryingId === entry.id || !configStatus.configured}
                      onClick={() => void handleRetry(entry.id)}
                      title={
                        configStatus.configured
                          ? "Retry background API delivery"
                          : "Configure WHATSAPP_API_URL & WHATSAPP_API_TOKEN to send via API"
                      }
                    >
                      <RefreshCw
                        className={`mr-1.5 h-3.5 w-3.5 ${
                          retryingId === entry.id ? "animate-spin" : ""
                        }`}
                      />
                      {retryingId === entry.id ? "Retrying..." : "Retry API"}
                    </Button>
                  ) : null}

                  <a
                    href={entry.waMeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-navy hover:bg-accent"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-primary" />
                    Open WhatsApp
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
