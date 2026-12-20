import { redirect } from "next/navigation";
import { SetupForm } from "@/components/auth/setup-form";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const status = await getBootstrapStatus();
  if (!status.needsInitialSetup) {
    const auth = await getServerAuthContext();
    redirect(auth ? "/" : "/login");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <SetupForm appName={status.appName} />
    </main>
  );
}
