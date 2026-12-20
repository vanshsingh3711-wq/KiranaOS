import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const status = await getBootstrapStatus();
  const auth = await getServerAuthContext();
  if (auth) {
    redirect("/");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <LoginForm appName={status.appName} needsInitialSetup={status.needsInitialSetup} />
    </main>
  );
}
