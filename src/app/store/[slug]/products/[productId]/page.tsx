import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StorefrontCartBar } from "@/components/storefront/storefront-cart-bar";
import { StorefrontHeader } from "@/components/storefront/storefront-header";
import { StorefrontProductDetail } from "@/components/storefront/storefront-product-detail";
import { getStorefrontSsrContext } from "@/modules/online-store/storefront-ssr";
import { getPublicStoreProductDetail } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; productId: string }>;
}): Promise<Metadata> {
  const { slug, productId } = await params;
  try {
    const detail = await getPublicStoreProductDetail(slug, productId);
    if (!detail) return { title: "Product Not Found" };
    return {
      title: `${detail.product.name} — ${detail.store.name}`,
      description: detail.product.onlineDescription ?? `${detail.product.name} at ₹${detail.product.sellingPrice}`,
    };
  } catch {
    return { title: "Product Not Found" };
  }
}

export default async function StorefrontProductPage({
  params,
}: {
  params: Promise<{ slug: string; productId: string }>;
}) {
  const { slug, productId } = await params;
  let detail = null;
  try {
    detail = await getPublicStoreProductDetail(slug, productId);
  } catch {
    notFound();
  }

  if (!detail) {
    notFound();
  }

  const ssrContext = await getStorefrontSsrContext({
    storeId: detail.store.id,
    slug: detail.store.slug,
  });

  return (
    <div className="min-h-screen bg-[#F4F7FA] pb-20 text-[#172B4D]">
      <StorefrontHeader
        store={detail.store}
        activePage="product"
        initialCartCount={ssrContext.cart?.itemCount ?? 0}
        customerSignedIn={Boolean(ssrContext.customer)}
      />
      <StorefrontProductDetail store={detail.store} product={detail.product} />
      <StorefrontCartBar storeSlug={detail.store.slug} initialCart={ssrContext.cart} />
    </div>
  );
}
