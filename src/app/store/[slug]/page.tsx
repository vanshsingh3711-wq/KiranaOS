import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StorefrontCatalogClient } from "@/components/storefront/storefront-catalog-client";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import {
  getPublicStoreOverview,
  listPublicStoreProducts,
  resolvePublicStoreBySlug,
} from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const resolved = await resolvePublicStoreBySlug(slug);
  if (!resolved) {
    return { title: "Store Unavailable — KiranaOS" };
  }
  return {
    title: `${resolved.dto.name} — Online Grocery Store`,
    description:
      resolved.dto.description ??
      `Order groceries, staples, dairy & daily essentials from ${resolved.dto.name}.`,
    manifest: `/store/${resolved.dto.slug}/manifest.webmanifest`,
  };
}

export default async function PublicStorefrontPage({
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
        activePage="home"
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
        mode="home"
        customerSignedIn={Boolean(ssrContext.customer)}
      />
    </div>
  );
}
