import { KIRANA_STARTER_CATALOG } from "./kirana-starter-catalog";

export interface ExternalBarcodeMatch {
  source: "starter_catalog" | "open_food_facts";
  barcode: string;
  name: string;
  brand: string | null;
  categoryHint: string | null;
  quantityLabel: string | null;
  hsnCode: string | null;
  gstRate: number | null;
  mrp: number | null;
  unitPreset: "COUNT_PCS" | "LOOSE_MASS" | "LOOSE_VOLUME";
  imageUrl: string | null;
}

/**
 * Resolves an unknown packaged barcode against:
 *  1. Built-in KiranaOS starter master catalog (instant, offline).
 *  2. Open Food Facts public v2 API (free, 4s timeout, best-effort).
 */
export async function lookupExternalBarcodeInfo(
  rawBarcode: string,
): Promise<ExternalBarcodeMatch | null> {
  const barcode = rawBarcode.trim().replace(/[^0-9A-Za-z]/g, "");
  if (barcode.length < 6 || barcode.length > 32) {
    return null;
  }

  // 1. Instant local master catalog match
  const starterHit = KIRANA_STARTER_CATALOG.find(
    (item) => item.barcode && item.barcode === barcode,
  );
  if (starterHit) {
    return {
      source: "starter_catalog",
      barcode,
      name: starterHit.name,
      brand: starterHit.brand,
      categoryHint: starterHit.categoryName,
      quantityLabel: null,
      hsnCode: starterHit.hsnCode,
      gstRate: starterHit.gstRate,
      mrp: starterHit.mrp,
      unitPreset: starterHit.unitPreset,
      imageUrl: null,
    };
  }

  // 2. Best-effort Open Food Facts lookup (numeric EAN/UPC only)
  if (!/^\d{8,14}$/.test(barcode)) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_en,brands,quantity,categories_tags,image_front_url`,
      {
        signal: controller.signal,
        headers: { "User-Agent": "KiranaOS/1.0 (+https://kiranaos.in)" },
      },
    ).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const json = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        quantity?: string;
        categories_tags?: string[];
        image_front_url?: string;
      };
    };

    if (json.status !== 1 || !json.product) {
      return null;
    }

    const rawName = (json.product.product_name_en || json.product.product_name || "").trim();
    if (!rawName) return null;

    const brand =
      json.product.brands
        ?.split(",")[0]
        ?.trim() || null;
    const qty = json.product.quantity?.trim() || null;
    const fullName =
      qty && !rawName.toLowerCase().includes(qty.toLowerCase())
        ? `${rawName} ${qty}`
        : rawName;

    const tags = (json.product.categories_tags ?? []).join(" ").toLowerCase();
    let categoryHint: string | null = null;
    if (/milk|dairy|butter|curd|cheese|yogurt|bread/.test(tags)) {
      categoryHint = "Dairy & Bread";
    } else if (/biscuit|cookie|snack|chip|chocolate|noodle|jam/.test(tags)) {
      categoryHint = "Biscuits & Snacks";
    } else if (/oil|ghee/.test(tags)) {
      categoryHint = "Oil & Ghee";
    } else if (/tea|coffee|beverage|drink|juice|water/.test(tags)) {
      categoryHint = "Tea, Coffee & Drinks";
    } else if (/spice|masala|condiment|seasoning/.test(tags)) {
      categoryHint = "Spices & Masala";
    } else if (/rice|dal|lentil|flour|grain|cereal|salt|sugar/.test(tags)) {
      categoryHint = "Atta, Rice & Dal";
    }

    return {
      source: "open_food_facts",
      barcode,
      name: fullName.slice(0, 180),
      brand: brand ? brand.slice(0, 100) : null,
      categoryHint,
      quantityLabel: qty,
      hsnCode: null,
      gstRate: null,
      mrp: null,
      unitPreset: "COUNT_PCS",
      imageUrl: json.product.image_front_url ?? null,
    };
  } catch {
    return null;
  }
}
