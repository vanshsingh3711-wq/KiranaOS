import { notFound } from "next/navigation";
import { StorefrontCatalogClient } from "@/components/storefront/storefront-catalog-client";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import {
  getPublicStoreOverview,
  listPublicStoreProducts,
} from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export default async function StorefrontSearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; categoryId?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const overview = await getPublicStoreOverview(slug);

  if (!overview) {
    notFound();
  }

  const [catalog, ssrContext] = await Promise.all([
    listPublicStoreProducts(slug, {
      q: sp.q?.trim() || undefined,
      categoryId:
        sp.categoryId && /^[0-9a-f-]{36}$/i.test(sp.categoryId) ? sp.categoryId : undefined,
      looseOnly: false,
      inStockOnly: false,
      page: 1,
      pageSize: 24,
    }),
    getStorefrontSsrContext({ storeId: overview.store.id, slug: overview.store.slug }),
  ]);

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#172B4D]">
      <StorefrontHeader
        store={overview.store}
        activePage="search"
        initialCartCount={ssrContext.cart?.itemCount ?? 0}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontCatalogClient
        store={overview.store}
        categories={overview.categories}
        initialItems={catalog.items}
        initialMeta={catalog.meta}
        initialCart={ssrContext.cart}
        initialQuery={sp.q ?? ""}
        initialCategoryId={sp.categoryId ?? ""}
        mode="search"
        customerSignedIn={Boolean(ssrContext.customer)}
      />
    </div>
  );
}
