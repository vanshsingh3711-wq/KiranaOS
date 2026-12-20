export interface AutoWhatsAppSummary {
  triggered?: boolean;
  status?: "QUEUED_LINK" | "SENT_API" | "FAILED";
}

export function formatAutoWhatsAppSuffix(auto?: AutoWhatsAppSummary | null): string {
  if (!auto?.triggered) return "";
  if (auto.status === "SENT_API") return " · WhatsApp sent automatically";
  if (auto.status === "FAILED") return " · WhatsApp send failed (retry in Settings)";
  if (auto.status === "QUEUED_LINK") return " · WhatsApp queued in Outbox";
  return "";
}
