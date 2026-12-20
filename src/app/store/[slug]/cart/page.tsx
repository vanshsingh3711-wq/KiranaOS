import { notFound } from "next/navigation";
import { StorefrontCartClient } from "@/components/storefront/storefront-cart-client";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { getStorefrontCart } from "@/modules/online-store/cart.service";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontCartPage({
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

  const cart =
    ssrContext.cart ??
    (await getStorefrontCart({
      slug: overview.store.slug,
      customerAccountId: ssrContext.customer?.customerAccountId,
    }));

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="cart"
        initialCartCount={cart.itemCount}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontCartClient
        store={overview.store}
        initialCart={cart}
        customerSignedIn={Boolean(ssrContext.customer)}
        customerPhone={ssrContext.customer?.phone ?? null}
      />
    </div>
  );
}
