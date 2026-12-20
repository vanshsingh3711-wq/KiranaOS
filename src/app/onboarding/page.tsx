import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/auth/onboarding-form";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const [status, auth] = await Promise.all([getBootstrapStatus(), getServerAuthContext()]);
  if (auth) {
    redirect("/");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <OnboardingForm appName={status.appName} />
    </main>
  );
}
