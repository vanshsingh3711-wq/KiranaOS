import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { PublicPassbookView } from "@/components/customers/public-passbook-view";
import {
  getPassbookCookieName,
  getPublicPassbookByToken,
} from "@/modules/customers/passbook.service";

export const dynamic = "force-dynamic";

export default async function CustomerPassbookPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const cookieStore = await cookies();
  const unlockCookie = cookieStore.get(getPassbookCookieName(token))?.value;
  const data = await getPublicPassbookByToken(token, unlockCookie);

  if (!data) {
    notFound();
  }

  return <PublicPassbookView initialData={data} />;
}
