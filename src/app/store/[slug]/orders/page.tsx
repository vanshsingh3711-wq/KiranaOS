import { notFound } from "next/navigation";
import { StorefrontCartBar } from "@/components/storefront/storefront-cart-bar";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { StorefrontOrdersClient } from "@/components/storefront/storefront-orders-client";
import { listCustomerStoreOrders } from "@/modules/online-store/customer-orders.service";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontOrdersPage({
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

  const ordersRes = ssrContext.customer
    ? await listCustomerStoreOrders({
        slug: overview.store.slug,
        customerAccountId: ssrContext.customer.customerAccountId,
        page: 1,
        pageSize: 20,
      })
    : { items: [] };

  return (
    <div className="min-h-screen bg-[#F4F7FA] pb-20 text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="orders"
        initialCartCount={ssrContext.cart?.itemCount ?? 0}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontOrdersClient
        store={overview.store}
        customerSignedIn={Boolean(ssrContext.customer)}
        initialOrders={ordersRes.items}
      />
      <StorefrontCartBar storeSlug={overview.store.slug} initialCart={ssrContext.cart} />
    </div>
  );
}
