import { notFound } from "next/navigation";
import { StorefrontAccountClient } from "@/components/storefront/storefront-account-client";
import { StorefrontCartBar } from "@/components/storefront/storefront-cart-bar";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { listCustomerAddresses } from "@/modules/online-store/customer-auth.service";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const overview = await getPublicStoreOverview(slug);

  if (!overview) {
    notFound();
  }

  const ssrContext = await getStorefrontSsrContext({
    storeId: overview.store.id,
    slug: overview.store.slug,
  });

  const initialAddresses = ssrContext.customer
    ? await listCustomerAddresses(
        ssrContext.customer.customerAccountId,
        overview.store.serviceablePincodes,
      )
    : [];

  return (
    <div className="min-h-screen bg-[#F4F7FA] pb-20 text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="account"
        initialCartCount={ssrContext.cart?.itemCount ?? 0}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontAccountClient
        store={overview.store}
        initialAccount={
          ssrContext.customer
            ? {
                id: ssrContext.customer.customerAccountId,
                phone: ssrContext.customer.phone,
                fullName: ssrContext.customer.fullName,
                email: ssrContext.customer.email,
                hasPassword: ssrContext.customer.hasPassword,
              }
            : null
        }
        initialAddresses={initialAddresses}
        nextPath={sp.next ?? null}
        otpEnabled={
          Boolean(process.env.OTP_PROVIDER_URL?.trim()) ||
          process.env.ENABLE_DEV_OTP_PREVIEW === "true"
        }
      />
      <StorefrontCartBar storeSlug={overview.store.slug} initialCart={ssrContext.cart} />
    </div>
  );
}
