import Link from "next/link";
import { notFound } from "next/navigation";
import { StorefrontCartBar } from "@/components/storefront/storefront-cart-bar";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { StorefrontOrderDetailClient } from "@/components/storefront/storefront-order-detail-client";
import { Button } from "@/components/ui/button";
import { getCustomerStoreOrderDetail } from "@/modules/online-store/customer-orders.service";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontOrderDetailPage({
  params,
}: {
  params: Promise<{ slug: string; orderId: string }>;
}) {
  const { slug, orderId } = await params;
  const overview = await getPublicStoreOverview(slug);

  if (!overview) {
    notFound();
  }

  const ssrContext = await getStorefrontSsrContext({
    storeId: overview.store.id,
    slug: overview.store.slug,
  });

  if (!ssrContext.customer) {
    return (
      <div className="min-h-screen bg-[#F4F7FA] pb-20 text-[#172B4D]">
        <StorefrontHeader
          store={overview.store}
          activePage="orders"
          initialCartCount={ssrContext.cart?.itemCount ?? 0}
          customerSignedIn={false}
        />
        <main className="mx-auto max-w-md px-3 py-8 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs">
            <h1 className="text-lg font-bold text-[#172B4D]">Sign in to track your order</h1>
            <Button
              asChild
              className="mt-4 min-h-[44px] w-full bg-[#16B8A6] text-white hover:bg-[#139c8d]"
            >
              <Link
                href={`/store/${overview.store.slug}/account?next=/store/${overview.store.slug}/orders/${orderId}`}
              >
                Sign In with Mobile OTP
              </Link>
            </Button>
          </div>
        </main>
      </div>
    );
  }

  let order = null;
  try {
    order = await getCustomerStoreOrderDetail({
      slug: overview.store.slug,
      customerAccountId: ssrContext.customer.customerAccountId,
      orderId,
    });
  } catch {
    notFound();
  }

  return (
    <div className="min-h-screen bg-[#F4F7FA] pb-20 text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="orders"
        initialCartCount={ssrContext.cart?.itemCount ?? 0}
        customerSignedIn
      />
      <StorefrontOrderDetailClient store={overview.store} initialOrder={order} />
      <StorefrontCartBar storeSlug={overview.store.slug} initialCart={ssrContext.cart} />
    </div>
  );
}
