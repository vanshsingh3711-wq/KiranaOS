import { notFound } from "next/navigation";
import { StorefrontCheckoutClient } from "@/components/storefront/storefront-checkout-client";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { getStorefrontCart } from "@/modules/online-store/cart.service";
import { listCustomerAddresses } from "@/modules/online-store/customer-auth.service";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontCheckoutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const overview = await getPublicStoreOverview(slug);

  if (!overview) {
    notFound();
  }

  const ssrContext = await getStorefrontSsrContext({
    storeId: overview.store.id,
    slug: overview.store.slug,
  });

  const [cart, initialAddresses] = await Promise.all([
    ssrContext.cart ??
      getStorefrontCart({
        slug: overview.store.slug,
        customerAccountId: ssrContext.customer?.customerAccountId,
      }),
    ssrContext.customer
      ? listCustomerAddresses(
          ssrContext.customer.customerAccountId,
          overview.store.serviceablePincodes,
        )
      : Promise.resolve([]),
  ]);

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="checkout"
        initialCartCount={cart.itemCount}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontCheckoutClient
        store={overview.store}
        initialCart={cart}
        customerSignedIn={Boolean(ssrContext.customer)}
        customerPhone={ssrContext.customer?.phone ?? null}
        customerName={ssrContext.customer?.fullName ?? null}
        initialAddresses={initialAddresses}
      />
    </div>
  );
}
