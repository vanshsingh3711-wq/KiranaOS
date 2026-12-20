import { NextRequest, NextResponse } from "next/server";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const resolved = await resolvePublicStoreBySlug(slug);
  if (!resolved) {
    return NextResponse.json(
      { ok: false, error: { code: "NOT_FOUND", message: "Storefront not found" } },
      { status: 404 },
    );
  }

  const store = resolved.dto;
  const manifest = {
    name: store.name,
    short_name: store.name.slice(0, 20),
    description:
      store.description ?? `Shop daily groceries online from ${store.name}.`,
    start_url: `/store/${store.slug}`,
    scope: `/store/${store.slug}`,
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#F4F7FA",
    theme_color: "#172B4D",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };

  return NextResponse.json(manifest, {
    status: 200,
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "public, max-age=300",
    },
  });
}
