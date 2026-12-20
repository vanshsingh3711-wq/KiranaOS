import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import {
  KiranaVoiceAssistant,
  type VoiceSampleCommand,
} from "@/components/voice/kirana-voice-assistant";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listVoiceHistory } from "@/modules/voice/executor";
import { prisma } from "@/shared/db/prisma";

export const dynamic = "force-dynamic";

export default async function KiranaVoicePage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const [initialHistory, topProducts, topCustomer] = await Promise.all([
    listVoiceHistory(auth.storeId, 30),
    prisma.product.findMany({
      where: { storeId: auth.storeId, isActive: true },
      orderBy: [{ name: "asc" }],
      take: 2,
      select: { name: true, sellingPrice: true },
    }),
    prisma.customer.findFirst({
      where: { storeId: auth.storeId, isActive: true },
      orderBy: [{ currentBalance: "desc" }, { name: "asc" }],
      select: { name: true },
    }),
  ]);

  const p1 = topProducts[0]?.name ?? "Maggi";
  const p2 = topProducts[1]?.name ?? p1;
  const custName = topCustomer?.name ?? "Mahesh";

  const sampleCommands: VoiceSampleCommand[] = [
    { label: `Cash: 2 ${p1}`, text: `2 ${p1} cash mein`, locale: "hinglish" },
    { label: `Sale: 1 ${p2}`, text: `Ek ${p2} cash mein`, locale: "hinglish" },
    {
      label: `Udhaar (${custName})`,
      text: `${custName} ke khate mein 100 rupaye jodo`,
      locale: "hinglish",
    },
    {
      label: `Paid (${custName})`,
      text: `${custName} ne 200 rupaye diye`,
      locale: "hinglish",
    },
    { label: "Electricity Exp.", text: "Aaj 500 rupaye electricity expense", locale: "hinglish" },
    { label: "Today's Sales", text: "Aaj kitni sale hui?", locale: "hi-IN" },
  ];

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <div className="mx-auto max-w-5xl space-y-4">
        <KiranaVoiceAssistant
          mode="workspace"
          initialHistory={initialHistory}
          sampleCommands={sampleCommands}
        />
      </div>
    </AppShell>
  );
}
