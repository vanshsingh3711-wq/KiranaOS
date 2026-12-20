import { randomUUID } from "node:crypto";

const BASE = process.env.KIRANA_BASE_URL || "http://localhost:3000";

async function api(path, { method = "GET", body, cookie, idempotent = false } = {}) {
  const headers = {
    origin: BASE,
    host: new URL(BASE).host,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers["cookie"] = `kirana_session=${cookie}`;
  if (idempotent) headers["idempotency-key"] = randomUUID();

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { res, json };
}

function extractCookie(res) {
  const sc = res.headers.get("set-cookie") || "";
  const m = sc.match(/kirana_session=([^;]+)/);
  return m ? m[1] : "";
}

function assertOk(resp, label) {
  if (!resp.res.ok || !resp.json?.ok) {
    throw new Error(`${label} failed (${resp.res.status}): ${JSON.stringify(resp.json)}`);
  }
  return resp.json.data;
}

function asList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

async function ensureCategory(cookie, mapByName, name) {
  const existing = mapByName.get(name.toLowerCase());
  if (existing) return existing.id;
  const created = assertOk(
    await api("/api/v1/categories", { method: "POST", cookie, body: { name } }),
    `Create category ${name}`,
  );
  mapByName.set(name.toLowerCase(), created);
  return created.id;
}

async function ensureSupplier(cookie, mapByName, spec) {
  const existing = mapByName.get(spec.name.toLowerCase());
  if (existing) return existing;
  const created = assertOk(
    await api("/api/v1/suppliers", { method: "POST", cookie, idempotent: true, body: spec }),
    `Create supplier ${spec.name}`,
  );
  mapByName.set(spec.name.toLowerCase(), created);
  return created;
}

async function ensureCustomer(cookie, mapByName, spec) {
  const existing = mapByName.get(spec.name.toLowerCase());
  if (existing) return existing;
  const created = assertOk(
    await api("/api/v1/customers", { method: "POST", cookie, idempotent: true, body: spec }),
    `Create customer ${spec.name}`,
  );
  mapByName.set(spec.name.toLowerCase(), created);
  return created;
}

async function main() {
  const status = await api("/api/v1/bootstrap/status");
  if (!status.res.ok) {
    throw new Error(`Server not reachable at ${BASE} (status ${status.res.status})`);
  }

  let cookie = "";
  if (status.json?.data?.needsInitialSetup) {
    const boot = await api("/api/v1/bootstrap/owner", {
      method: "POST",
      body: {
        businessName: "Shree Ganesh Supermart Pvt Ltd",
        storeName: "Shree Ganesh Kirana (Main)",
        phone: "9876543210",
        address: "14 MG Road, Kothrud, Pune 411038",
        gstRegistrationType: "REGULAR",
        gstin: "27ABCDE1234F1Z5",
        defaultLocale: "en",
        ownerName: "Ramesh Agarwal",
        username: "owner",
        password: "Password@123",
      },
    });
    assertOk(boot, "Bootstrap owner");
    cookie = extractCookie(boot.res);
    console.log("Created initial store & Owner: owner / Password@123");
  } else {
    const login = await api("/api/v1/auth/login", {
      method: "POST",
      body: { username: "owner", password: "Password@123" },
    });
    if (!login.res.ok) {
      throw new Error(
        `Store already initialized with non-default credentials; could not sign in as owner / Password@123.`,
      );
    }
    cookie = extractCookie(login.res);
    console.log("Signed in as owner / Password@123");
  }

  // 0. Ensure Shop UPI ID is set for Customer Passbook UPI pay links
  const storeRes = assertOk(await api("/api/v1/store", { cookie }), "Get store");
  if (!storeRes.upiId) {
    await api("/api/v1/store", {
      method: "PATCH",
      cookie,
      body: {
        name: storeRes.name,
        address: storeRes.address ?? "",
        phone: storeRes.phone ?? "",
        email: storeRes.email ?? "",
        upiId: "shreeganeshkirana@okicici",
        gstRegistrationType: storeRes.gstRegistrationType,
        gstin: storeRes.gstin ?? "",
        defaultLocale: storeRes.defaultLocale,
        receiptHeader: storeRes.receiptHeader ?? "",
        receiptFooter: storeRes.receiptFooter ?? "",
        allowNegativeStock: storeRes.allowNegativeStock,
        expiryAlertDays: storeRes.expiryAlertDays,
        defaultMinStock: Number(storeRes.defaultMinStock),
      },
    });
  }

  // 1. Staff Accounts
  const staffRes = asList(assertOk(await api("/api/v1/staff", { cookie }), "List staff"));
  const existingUsernames = new Set(staffRes.map((s) => s.username.toLowerCase()));
  const staffToSeed = [
    {
      fullName: "Asha Cashier",
      username: "cashier",
      phone: "9811122233",
      role: "CASHIER",
      password: "Password@123",
      maxDiscountPct: 10,
    },
    {
      fullName: "Vikram Deshmukh",
      username: "manager",
      phone: "9823011223",
      role: "MANAGER",
      password: "Password@123",
      maxDiscountPct: 15,
    },
    {
      fullName: "Sunil Kale",
      username: "inventory",
      phone: "9765099887",
      role: "INVENTORY_MANAGER",
      password: "Password@123",
      maxDiscountPct: 0,
    },
  ];
  for (const st of staffToSeed) {
    if (!existingUsernames.has(st.username)) {
      await api("/api/v1/staff", { method: "POST", cookie, body: st });
    }
  }

  // 2. Units & Categories
  const units = asList(assertOk(await api("/api/v1/units", { cookie }), "List units"));
  const uId = (code) => {
    const found = units.find((u) => u.code === code);
    if (!found) throw new Error(`Missing unit ${code}`);
    return found.id;
  };
  const kgId = uId("kg");
  const gId = uId("g");
  const lId = uId("L");
  const mlId = uId("ml");
  const pcsId = uId("pcs");
  const pktId = uId("pkt");
  const boxId = uId("box");

  const catList = asList(
    assertOk(await api("/api/v1/categories", { cookie }), "List categories"),
  );
  const catByName = new Map(catList.map((c) => [c.name.toLowerCase(), c]));
  const catGrains = await ensureCategory(cookie, catByName, "Grains & Pulses");
  const catDairy = await ensureCategory(cookie, catByName, "Dairy & Beverages");
  const catSnacks = await ensureCategory(cookie, catByName, "Packaged Foods");
  const catOils = await ensureCategory(cookie, catByName, "Cooking Oil & Ghee");
  const catSpices = await ensureCategory(cookie, catByName, "Spices & Masala");
  const catTeaSugar = await ensureCategory(cookie, catByName, "Tea, Coffee & Sugar");
  const catHomeCare = await ensureCategory(cookie, catByName, "Personal & Home Care");

  // 3. Suppliers
  const supListRes = assertOk(
    await api("/api/v1/suppliers?pageSize=100", { cookie }),
    "List suppliers",
  );
  const supByName = new Map((supListRes.items ?? supListRes).map((s) => [s.name.toLowerCase(), s]));

  const supSahyadri = await ensureSupplier(cookie, supByName, {
    name: "Sahyadri Wholesale Traders",
    contactPerson: "Suhas Kulkarni",
    phone: "9822011122",
    gstin: "27XYZDE1234F1Z9",
    address: "Market Yard, Gultekdi, Pune",
    defaultPaymentTermsDays: 10,
  });
  const supGrainMandi = await ensureSupplier(cookie, supByName, {
    name: "Pune APMC Grain & Dal Mandi",
    contactPerson: "Harish Oswal",
    phone: "9823144556",
    gstin: "27AAACP4512D1Z2",
    address: "Gala 112, APMC Market Yard, Pune",
    defaultPaymentTermsDays: 15,
  });
  const supFmcg = await ensureSupplier(cookie, supByName, {
    name: "Mahalaxmi FMCG Distributors",
    contactPerson: "Nitin Shah",
    phone: "9850077889",
    gstin: "27BBBCM9821K1Z8",
    address: "Sinhagad Road Warehouse, Pune",
    defaultPaymentTermsDays: 7,
  });
  const supDairy = await ensureSupplier(cookie, supByName, {
    name: "Kothrud Dairy & Cold Chain",
    contactPerson: "Ganesh Shinde",
    phone: "9764022334",
    address: "Paud Phata, Kothrud, Pune",
    defaultPaymentTermsDays: 3,
  });

  // 4. Products (31 realistic Kirana SKUs across Packed, Multi-Unit, Loose Weight, Loose Oil, Batch/Expiry)
  const existingProdList = assertOk(
    await api("/api/v1/products?isActive=all&pageSize=100", { cookie }),
    "List products",
  );
  const existingProdRows = existingProdList.items ?? existingProdList;
  const prodBySku = new Map(existingProdRows.map((p) => [p.sku.toUpperCase(), p]));

  // Enrich searchAliases on initial seed products if missing
  const aliasPatches = {
    "DAL-TOOR-1": "arhar dal, toor dal, tur dal, dal loose, तूर डाळ",
    "FORT-OIL-1L": "tel, oil, sunflower oil, fortune oil, तेल",
    "AML-GOLD-1L": "doodh, milk, amul milk, दूध",
    "TATA-SALT-1": "namak, salt, meeth, मीठ",
    "MAG-70G": "noodles, maggi, मैगी",
  };
  for (const [sku, aliases] of Object.entries(aliasPatches)) {
    const existing = prodBySku.get(sku);
    if (existing && !existing.searchAliases) {
      const detail = assertOk(await api(`/api/v1/products/${existing.id}`, { cookie }), `Fetch ${sku}`);
      const detailUnits = detail.units ?? detail.productUnits ?? [];
      await api(`/api/v1/products/${existing.id}`, {
        method: "PATCH",
        cookie,
        body: {
          name: detail.name,
          brand: detail.brand,
          categoryId: detail.categoryId,
          preferredSupplierId: detail.preferredSupplierId,
          searchAliases: aliases,
          sku: detail.sku,
          barcode: detail.barcode,
          hsnCode: detail.hsnCode,
          baseUnitId: detail.baseUnitId,
          defaultPurchaseUnitId: detail.defaultPurchaseUnitId,
          purchaseToBaseFactor: Number(
            detailUnits.find((u) => u.unitId === detail.defaultPurchaseUnitId)?.factorToBase ?? 1,
          ),
          defaultSaleUnitId: detail.defaultSaleUnitId,
          saleToBaseFactor: Number(
            detailUnits.find((u) => u.unitId === detail.defaultSaleUnitId)?.factorToBase ?? 1,
          ),
          purchasePrice: Number(detail.purchasePrice),
          mrp: Number(detail.mrp),
          sellingPrice: Number(detail.sellingPrice),
          taxMode: detail.taxMode,
          gstRate: Number(detail.gstRate),
          minStockLevel: Number(detail.minStockLevel),
          measurementType: detail.measurementType,
          isLoose: detail.isLoose,
          allowMixedDomainConversion: detail.allowMixedDomainConversion,
          trackBatches: detail.trackBatches,
          trackExpiry: detail.trackExpiry,
          imageUrl: detail.imageUrl,
          isActive: detail.isActive,
          alternateUnits: [],
        },
      });
    }
  }

  const productCatalogSpecs = [
    // --- Loose Grains, Rice, Atta, Sugar, Spices, Dry Fruits (MASS: g base, kg sale/purchase) ---
    {
      name: "Kolam Rice Loose",
      brand: "Shreeji",
      searchAliases: "chawal, kolam rice, tandul, rice loose, तांदूळ, चावल",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "RICE-KOLAM",
      hsnCode: "1006",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "54.00",
      mrp: "76.00",
      sellingPrice: "68.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 15000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Indrayani Rice Loose",
      brand: "Maval Agro",
      searchAliases: "chawal, indrayani, bhog rice, इंद्रायणी तांदूळ",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "RICE-INDRA",
      hsnCode: "1006",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "68.00",
      mrp: "92.00",
      sellingPrice: "84.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 10000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Chakki Fresh Atta Loose",
      brand: "MP Sharbati",
      searchAliases: "atta, wheat flour, gehu atta, pith, गव्हाचे पीठ, आटा",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "ATTA-SHARBATI",
      hsnCode: "1101",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "34.00",
      mrp: "48.00",
      sellingPrice: "42.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 20000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Refined Sugar (Chini) Loose",
      brand: "Baramati",
      searchAliases: "chini, sakhar, sugar, साखर, चीनी",
      categoryId: catTeaSugar,
      preferredSupplierId: supGrainMandi.id,
      sku: "SUGAR-LOOSE",
      hsnCode: "1701",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "39.00",
      mrp: "50.00",
      sellingPrice: "46.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 15000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Moong Dal Yellow Loose",
      brand: "Desi Harvest",
      searchAliases: "moong dal, mug dal, मूग डाळ, मूंग दाल",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "DAL-MOONG",
      hsnCode: "0713",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "102.00",
      mrp: "135.00",
      sellingPrice: "124.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Kabuli Chana Loose",
      brand: "Desi Harvest",
      searchAliases: "chole, kabuli chana, harbhara, छोले",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "CHANA-KABULI",
      hsnCode: "0713",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "114.00",
      mrp: "152.00",
      sellingPrice: "140.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 6000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Poha Thick (Kanda Poha)",
      brand: "Indori",
      searchAliases: "poha, pohe, chivda, पोहे, पोहा",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "POHA-THICK",
      hsnCode: "1104",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "45.00",
      mrp: "64.00",
      sellingPrice: "58.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Turmeric Powder (Haldi) Loose",
      brand: "Sangli Special",
      searchAliases: "haldi, halad, turmeric, हळद, हल्दी",
      categoryId: catSpices,
      preferredSupplierId: supSahyadri.id,
      sku: "SPICE-HALDI",
      hsnCode: "0910",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "185.00",
      mrp: "260.00",
      sellingPrice: "240.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 3000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Almonds (Badam) California Loose",
      brand: "Royal Dryfruit",
      searchAliases: "badam, almonds, dry fruits, बदाम",
      categoryId: catGrains,
      preferredSupplierId: supSahyadri.id,
      sku: "DRY-BADAM",
      hsnCode: "0802",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "680.00",
      mrp: "880.00",
      sellingPrice: "820.00",
      gstRate: "12.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 2000,
      measurementType: "MASS",
      isLoose: true,
    },
    {
      name: "Groundnut (Shengdana) Loose",
      brand: "Satara Farms",
      searchAliases: "shengdana, moongfali, peanut, शेंगदाणे",
      categoryId: catGrains,
      preferredSupplierId: supGrainMandi.id,
      sku: "NUT-SHENG",
      hsnCode: "1202",
      baseUnitId: gId,
      defaultPurchaseUnitId: kgId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgId,
      saleToBaseFactor: 1000,
      purchasePrice: "118.00",
      mrp: "160.00",
      sellingPrice: "145.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 5000,
      measurementType: "MASS",
      isLoose: true,
    },

    // --- Loose Oil / Liquid (VOLUME: ml base, L sale/purchase) ---
    {
      name: "Mustard Oil (Kachi Ghani) Loose",
      brand: "Dhara Loose",
      searchAliases: "sarson tel, mohri tel, mustard oil, सरसों तेल",
      categoryId: catOils,
      preferredSupplierId: supSahyadri.id,
      sku: "OIL-SARSON",
      hsnCode: "1514",
      baseUnitId: mlId,
      defaultPurchaseUnitId: lId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: lId,
      saleToBaseFactor: 1000,
      purchasePrice: "142.00",
      mrp: "180.00",
      sellingPrice: "168.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8000,
      measurementType: "VOLUME",
      isLoose: true,
    },
    {
      name: "Groundnut Filter Oil Loose",
      brand: "Shreeji Ghani",
      searchAliases: "shengdana tel, groundnut oil, peanut oil, शेंगदाणा तेल",
      categoryId: catOils,
      preferredSupplierId: supSahyadri.id,
      sku: "OIL-SHENG",
      hsnCode: "1508",
      baseUnitId: mlId,
      defaultPurchaseUnitId: lId,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: lId,
      saleToBaseFactor: 1000,
      purchasePrice: "165.00",
      mrp: "210.00",
      sellingPrice: "195.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 6000,
      measurementType: "VOLUME",
      isLoose: true,
    },

    // --- Dairy & Fresh (Batch + Expiry) ---
    {
      name: "Amul Taaza Milk 500ml",
      brand: "Amul",
      searchAliases: "doodh, milk, amul taaza, दूध",
      categoryId: catDairy,
      preferredSupplierId: supDairy.id,
      sku: "AML-TAAZA-500",
      barcode: "8901262010023",
      hsnCode: "0401",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "25.50",
      mrp: "28.00",
      sellingPrice: "28.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 10,
      trackBatches: true,
      trackExpiry: true,
    },
    {
      name: "Amul Butter 100g",
      brand: "Amul",
      searchAliases: "makhan, butter, amul butter, लोणी",
      categoryId: catDairy,
      preferredSupplierId: supDairy.id,
      sku: "AML-BUTTER-100",
      barcode: "8901262010085",
      hsnCode: "0405",
      baseUnitId: pcsId,
      defaultPurchaseUnitId: pcsId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsId,
      saleToBaseFactor: 1,
      purchasePrice: "52.00",
      mrp: "60.00",
      sellingPrice: "58.00",
      gstRate: "12.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 6,
      trackBatches: true,
      trackExpiry: true,
    },
    {
      name: "Britannia Brown Bread 400g",
      brand: "Britannia",
      searchAliases: "bread, brown bread, pav, ब्रेड",
      categoryId: catDairy,
      preferredSupplierId: supDairy.id,
      sku: "BRIT-BREAD-400",
      barcode: "8901063010116",
      hsnCode: "1905",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "40.00",
      mrp: "50.00",
      sellingPrice: "48.00",
      gstRate: "0.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 4,
      trackBatches: true,
      trackExpiry: true,
    },
    {
      name: "Mother Dairy Dahi Cup 400g",
      brand: "Mother Dairy",
      searchAliases: "dahi, curd, yogurt, दही",
      categoryId: catDairy,
      preferredSupplierId: supDairy.id,
      sku: "MD-DAHI-400",
      barcode: "8901648010444",
      hsnCode: "0403",
      baseUnitId: pcsId,
      defaultPurchaseUnitId: pcsId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsId,
      saleToBaseFactor: 1,
      purchasePrice: "44.00",
      mrp: "55.00",
      sellingPrice: "52.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 5,
      trackBatches: true,
      trackExpiry: true,
    },

    // --- Packaged Snacks, Tea, Masala, Biscuits ---
    {
      name: "Parle-G Gold Biscuit 80g",
      brand: "Parle",
      searchAliases: "biscuit, parle g, 10 wala biscuit, बिस्किट",
      categoryId: catSnacks,
      preferredSupplierId: supFmcg.id,
      sku: "PARLE-G-10",
      barcode: "8901719110016",
      hsnCode: "1905",
      baseUnitId: pktId,
      defaultPurchaseUnitId: boxId,
      purchaseToBaseFactor: 24,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "204.00",
      mrp: "10.00",
      sellingPrice: "10.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 24,
    },
    {
      name: "Good Day Butter Biscuit 75g",
      brand: "Britannia",
      searchAliases: "biscuit, good day, butter biscuit",
      categoryId: catSnacks,
      preferredSupplierId: supFmcg.id,
      sku: "GOODDAY-10",
      barcode: "8901063140028",
      hsnCode: "1905",
      baseUnitId: pktId,
      defaultPurchaseUnitId: boxId,
      purchaseToBaseFactor: 20,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "170.00",
      mrp: "10.00",
      sellingPrice: "10.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 15,
    },
    {
      name: "Lays Classic Salted ₹10",
      brand: "PepsiCo",
      searchAliases: "chips, lays, 10 wale chips, wafers, चिप्स",
      categoryId: catSnacks,
      preferredSupplierId: supFmcg.id,
      sku: "LAYS-SALT-10",
      barcode: "8901491101813",
      hsnCode: "2005",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "8.30",
      mrp: "10.00",
      sellingPrice: "10.00",
      gstRate: "12.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 15,
    },
    {
      name: "Kurkure Masala Munch ₹20",
      brand: "PepsiCo",
      searchAliases: "kurkure, chips, snacks, नमकीन",
      categoryId: catSnacks,
      preferredSupplierId: supFmcg.id,
      sku: "KURKURE-20",
      barcode: "8901491103015",
      hsnCode: "2106",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "16.50",
      mrp: "20.00",
      sellingPrice: "20.00",
      gstRate: "12.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 12,
    },
    {
      name: "Red Label Tea 250g",
      brand: "Brooke Bond",
      searchAliases: "chai, chai patti, chaha, tea, चहा, चाय",
      categoryId: catTeaSugar,
      preferredSupplierId: supFmcg.id,
      sku: "TEA-RED-250",
      barcode: "8901030843211",
      hsnCode: "0902",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "124.00",
      mrp: "155.00",
      sellingPrice: "145.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8,
    },
    {
      name: "Everest Garam Masala 100g",
      brand: "Everest",
      searchAliases: "masala, garam masala, मसाला",
      categoryId: catSpices,
      preferredSupplierId: supFmcg.id,
      sku: "EVR-GARAM-100",
      barcode: "8901786011005",
      hsnCode: "0910",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "72.00",
      mrp: "94.00",
      sellingPrice: "88.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8,
    },
    {
      name: "Aashirvaad Shudh Atta 5kg",
      brand: "ITC",
      searchAliases: "atta 5kg, aashirvaad, wheat flour pack",
      categoryId: catGrains,
      preferredSupplierId: supFmcg.id,
      sku: "AASH-ATTA-5KG",
      barcode: "8901725121211",
      hsnCode: "1101",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "225.00",
      mrp: "280.00",
      sellingPrice: "265.00",
      gstRate: "5.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 6,
    },

    // --- Home & Personal Care ---
    {
      name: "Surf Excel Easy Wash 1kg",
      brand: "HUL",
      searchAliases: "detergent, surf, washing powder, कपडे पावडर",
      categoryId: catHomeCare,
      preferredSupplierId: supFmcg.id,
      sku: "SURF-EASY-1KG",
      barcode: "8901030701122",
      hsnCode: "3402",
      baseUnitId: pktId,
      defaultPurchaseUnitId: pktId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pktId,
      saleToBaseFactor: 1,
      purchasePrice: "116.00",
      mrp: "145.00",
      sellingPrice: "138.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 6,
    },
    {
      name: "Vim Dishwash Bar 300g",
      brand: "HUL",
      searchAliases: "vim, bartan sabun, dishwash bar",
      categoryId: catHomeCare,
      preferredSupplierId: supFmcg.id,
      sku: "VIM-BAR-300",
      barcode: "8901030642012",
      hsnCode: "3401",
      baseUnitId: pcsId,
      defaultPurchaseUnitId: pcsId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsId,
      saleToBaseFactor: 1,
      purchasePrice: "26.00",
      mrp: "35.00",
      sellingPrice: "32.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 10,
    },
    {
      name: "Lifebuoy Total Soap 125g",
      brand: "HUL",
      searchAliases: "sabun, soap, lifebuoy, साबण",
      categoryId: catHomeCare,
      preferredSupplierId: supFmcg.id,
      sku: "LIFE-SOAP-125",
      barcode: "8901030611025",
      hsnCode: "3401",
      baseUnitId: pcsId,
      defaultPurchaseUnitId: pcsId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsId,
      saleToBaseFactor: 1,
      purchasePrice: "29.00",
      mrp: "38.00",
      sellingPrice: "36.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 12,
    },
    {
      name: "Colgate Strong Teeth 100g",
      brand: "Colgate",
      searchAliases: "toothpaste, colgate, manjan, दंतमंजन",
      categoryId: catHomeCare,
      preferredSupplierId: supFmcg.id,
      sku: "COLG-ST-100",
      barcode: "8901314010018",
      hsnCode: "3306",
      baseUnitId: pcsId,
      defaultPurchaseUnitId: pcsId,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsId,
      saleToBaseFactor: 1,
      purchasePrice: "52.00",
      mrp: "68.00",
      sellingPrice: "64.00",
      gstRate: "18.00",
      taxMode: "INCLUSIVE",
      minStockLevel: 8,
    },
  ];

  const newlyCreatedSkus = [];
  for (const spec of productCatalogSpecs) {
    if (!prodBySku.has(spec.sku)) {
      const created = assertOk(
        await api("/api/v1/products", { method: "POST", cookie, idempotent: true, body: spec }),
        `Create product ${spec.sku}`,
      );
      prodBySku.set(spec.sku, created);
      newlyCreatedSkus.push(spec.sku);
    }
  }

  // 5. Open Cash Register if closed
  const regRes = assertOk(await api("/api/v1/cash-register/current", { cookie }), "Register status");
  const isRegOpen = Boolean(regRes?.isOpen || regRes?.activeSession || regRes?.session?.status === "OPEN");
  if (!isRegOpen) {
    const openResp = await api("/api/v1/cash-register/open", {
      method: "POST",
      cookie,
      idempotent: true,
      body: { openingCash: "5000.00" },
    });
    if (!openResp.res.ok && openResp.res.status !== 409) {
      assertOk(openResp, "Open register");
    }
  }

  // 6. Purchase Stock for Newly Created Products (so every SKU has realistic on-hand qty & payable balance)
  if (newlyCreatedSkus.length > 0) {
    const exp3d = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const exp6d = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    const exp14d = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

    const pId = (sku) => prodBySku.get(sku).id;

    // Receipt A: Grains, Rice, Atta, Sugar from Pune APMC Grain & Dal Mandi (partial payment -> realistic supplier payable)
    const grainItems = [
      { sku: "RICE-KOLAM", unitId: kgId, qty: "60", price: "54.00", gst: "0.00" },
      { sku: "RICE-INDRA", unitId: kgId, qty: "40", price: "68.00", gst: "0.00" },
      { sku: "ATTA-SHARBATI", unitId: kgId, qty: "75", price: "34.00", gst: "0.00" },
      { sku: "SUGAR-LOOSE", unitId: kgId, qty: "50", price: "39.00", gst: "5.00" },
      { sku: "DAL-MOONG", unitId: kgId, qty: "25", price: "102.00", gst: "0.00" },
      { sku: "CHANA-KABULI", unitId: kgId, qty: "20", price: "114.00", gst: "0.00" },
      { sku: "POHA-THICK", unitId: kgId, qty: "25", price: "45.00", gst: "0.00" },
      { sku: "NUT-SHENG", unitId: kgId, qty: "15", price: "118.00", gst: "5.00" },
    ].filter((it) => newlyCreatedSkus.includes(it.sku));

    if (grainItems.length > 0) {
      assertOk(
        await api("/api/v1/purchases", {
          method: "POST",
          cookie,
          idempotent: true,
          body: {
            supplierId: supGrainMandi.id,
            supplierInvoiceNo: `APMC-${Date.now().toString().slice(-4)}`,
            items: grainItems.map((it) => ({
              productId: pId(it.sku),
              unitId: it.unitId,
              unitQty: it.qty,
              unitPrice: it.price,
              gstRate: it.gst,
            })),
            initialPayment: { paymentMethod: "BANK_TRANSFER", amount: "10000.00" },
          },
        }),
        "Purchase grain receipt",
      );
    }

    // Receipt B: Loose Oils, Spices, Dry Fruits from Sahyadri Wholesale
    const oilSpiceItems = [
      { sku: "OIL-SARSON", unitId: lId, qty: "20", price: "142.00", gst: "5.00" },
      { sku: "OIL-SHENG", unitId: lId, qty: "15", price: "165.00", gst: "5.00" },
      { sku: "SPICE-HALDI", unitId: kgId, qty: "8", price: "185.00", gst: "5.00" },
      { sku: "DRY-BADAM", unitId: kgId, qty: "6", price: "680.00", gst: "12.00" },
    ].filter((it) => newlyCreatedSkus.includes(it.sku));

    if (oilSpiceItems.length > 0) {
      assertOk(
        await api("/api/v1/purchases", {
          method: "POST",
          cookie,
          idempotent: true,
          body: {
            supplierId: supSahyadri.id,
            supplierInvoiceNo: `SAH-${Date.now().toString().slice(-4)}`,
            items: oilSpiceItems.map((it) => ({
              productId: pId(it.sku),
              unitId: it.unitId,
              unitQty: it.qty,
              unitPrice: it.price,
              gstRate: it.gst,
            })),
            initialPayment: { paymentMethod: "UPI", amount: "6000.00" },
          },
        }),
        "Purchase oil/spice receipt",
      );
    }

    // Receipt C: Dairy & Bread from Kothrud Dairy (with short expiry dates for alerts)
    const dairyItems = [
      { sku: "AML-TAAZA-500", unitId: pktId, qty: "30", price: "25.50", gst: "0.00", batch: "TZ-04", exp: exp6d },
      { sku: "AML-BUTTER-100", unitId: pcsId, qty: "18", price: "52.00", gst: "12.00", batch: "BT-14", exp: exp14d },
      { sku: "BRIT-BREAD-400", unitId: pktId, qty: "12", price: "40.00", gst: "0.00", batch: "BR-03", exp: exp3d },
      { sku: "MD-DAHI-400", unitId: pcsId, qty: "15", price: "44.00", gst: "5.00", batch: "DH-06", exp: exp6d },
    ].filter((it) => newlyCreatedSkus.includes(it.sku));

    if (dairyItems.length > 0) {
      assertOk(
        await api("/api/v1/purchases", {
          method: "POST",
          cookie,
          idempotent: true,
          body: {
            supplierId: supDairy.id,
            supplierInvoiceNo: `KDC-${Date.now().toString().slice(-4)}`,
            items: dairyItems.map((it) => ({
              productId: pId(it.sku),
              unitId: it.unitId,
              unitQty: it.qty,
              unitPrice: it.price,
              gstRate: it.gst,
              batchNumber: it.batch,
              expiryDate: it.exp,
            })),
            initialPayment: { paymentMethod: "CASH", amount: "2000.00" },
          },
        }),
        "Purchase dairy receipt",
      );
    }

    // Receipt D: FMCG Biscuits, Chips, Tea, Soaps (Lifebuoy only 4 pcs -> triggers Low Stock Alert!)
    const fmcgItems = [
      { sku: "PARLE-G-10", unitId: boxId, qty: "3", price: "204.00", gst: "18.00" },
      { sku: "GOODDAY-10", unitId: boxId, qty: "2", price: "170.00", gst: "18.00" },
      { sku: "LAYS-SALT-10", unitId: pktId, qty: "36", price: "8.30", gst: "12.00" },
      { sku: "KURKURE-20", unitId: pktId, qty: "24", price: "16.50", gst: "12.00" },
      { sku: "TEA-RED-250", unitId: pktId, qty: "20", price: "124.00", gst: "5.00" },
      { sku: "EVR-GARAM-100", unitId: pktId, qty: "18", price: "72.00", gst: "5.00" },
      { sku: "AASH-ATTA-5KG", unitId: pktId, qty: "14", price: "225.00", gst: "5.00" },
      { sku: "SURF-EASY-1KG", unitId: pktId, qty: "12", price: "116.00", gst: "18.00" },
      { sku: "VIM-BAR-300", unitId: pcsId, qty: "24", price: "26.00", gst: "18.00" },
      { sku: "LIFE-SOAP-125", unitId: pcsId, qty: "4", price: "29.00", gst: "18.00" },
      { sku: "COLG-ST-100", unitId: pcsId, qty: "16", price: "52.00", gst: "18.00" },
    ].filter((it) => newlyCreatedSkus.includes(it.sku));

    if (fmcgItems.length > 0) {
      assertOk(
        await api("/api/v1/purchases", {
          method: "POST",
          cookie,
          idempotent: true,
          body: {
            supplierId: supFmcg.id,
            supplierInvoiceNo: `FMCG-${Date.now().toString().slice(-4)}`,
            items: fmcgItems.map((it) => ({
              productId: pId(it.sku),
              unitId: it.unitId,
              unitQty: it.qty,
              unitPrice: it.price,
              gstRate: it.gst,
            })),
            initialPayment: { paymentMethod: "BANK_TRANSFER", amount: "7500.00" },
          },
        }),
        "Purchase FMCG receipt",
      );
    }

    // 1 Damage Stock Adjustment (torn corner of rice sack -> 500g)
    if (newlyCreatedSkus.includes("RICE-KOLAM")) {
      await api("/api/v1/inventory/adjustments", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          productId: pId("RICE-KOLAM"),
          movementType: "DAMAGE_WRITE_OFF",
          unitId: gId,
          unitQty: "500",
          reason: "Torn corner on 1 Kolam rice sack during unloading",
        },
      });
    }
  }

  // 6b. Ensure at least 1 Open Purchase Order exists for Purchases -> Orders
  const poList = asList(
    assertOk(await api("/api/v1/purchase-orders?pageSize=10", { cookie }), "List POs"),
  );
  if (poList.length === 0 && prodBySku.has("LIFE-SOAP-125") && prodBySku.has("PARLE-G-10")) {
    assertOk(
      await api("/api/v1/purchase-orders", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          supplierId: supFmcg.id,
          status: "ORDERED",
          notes: "Weekly restock order for Lifebuoy Soap & Parle-G",
          items: [
            {
              productId: prodBySku.get("LIFE-SOAP-125").id,
              unitId: pcsId,
              orderedQty: "24",
              expectedUnitPrice: "29.00",
            },
            {
              productId: prodBySku.get("PARLE-G-10").id,
              unitId: boxId,
              orderedQty: "2",
              expectedUnitPrice: "204.00",
            },
          ],
        },
      }),
      "Create Open PO",
    );
  }

  // 7. Neighbourhood Customers & Udhaar Ledger Activity
  const custRes = assertOk(
    await api("/api/v1/customers?pageSize=100", { cookie }),
    "List customers",
  );
  const custByName = new Map((custRes.items ?? custRes).map((c) => [c.name.toLowerCase(), c]));
  const hadExtraCustomers = custByName.has("sunita patil");

  await ensureCustomer(cookie, custByName, {
    name: "Mahesh Sharma",
    phone: "9822233344",
    address: "Flat 402, Karve Nagar",
    creditLimit: "5000.00",
    paymentTermsDays: 15,
  });
  const custSunita = await ensureCustomer(cookie, custByName, {
    name: "Sunita Patil",
    phone: "9823045112",
    address: "Shastri Nagar, Kothrud",
    creditLimit: "4000.00",
    paymentTermsDays: 15,
  });
  const custRajesh = await ensureCustomer(cookie, custByName, {
    name: "Rajesh Kulkarni",
    phone: "9850123490",
    address: "Paud Road, Near MIT",
    creditLimit: "3000.00",
    paymentTermsDays: 10,
  });
  const custAnjali = await ensureCustomer(cookie, custByName, {
    name: "Anjali Joshi",
    phone: "9765401234",
    address: "Dahanukar Colony",
    creditLimit: "5000.00",
    paymentTermsDays: 15,
  });
  const custSandeep = await ensureCustomer(cookie, custByName, {
    name: "Sandeep More",
    phone: "9890112233",
    address: "Vanaz Corner",
    creditLimit: "2500.00",
    paymentTermsDays: 7,
  });
  const custHotel = await ensureCustomer(cookie, custByName, {
    name: "Prakash Hotel & Canteen",
    phone: "9822556677",
    address: "Shop 4, Paud Phata Main Road",
    creditLimit: "15000.00",
    paymentTermsDays: 15,
  });
  const custKavita = await ensureCustomer(cookie, custByName, {
    name: "Kavita Deshpande",
    phone: "9922334455",
    address: "Rambaug Colony",
    creditLimit: "3000.00",
    paymentTermsDays: 15,
  });

  if (!hadExtraCustomers) {
    const pId = (sku) => prodBySku.get(sku).id;

    // Sale 1: Walk-in Morning Cash Counter Sale (Milk, Bread, Butter, Tea)
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          items: [
            { productId: pId("AML-TAAZA-500"), unitId: pktId, unitQty: "2" },
            { productId: pId("BRIT-BREAD-400"), unitId: pktId, unitQty: "1" },
            { productId: pId("AML-BUTTER-100"), unitId: pcsId, unitQty: "1" },
            { productId: pId("TEA-RED-250"), unitId: pktId, unitQty: "1" },
          ],
          payments: [{ paymentMethod: "CASH", amount: "307.00" }],
        },
      }),
      "Sale 1 morning cash",
    );

    // Sale 2: Walk-in UPI Sale with Loose Grocery Weights (1.5 kg Kolam Rice, 750 g Sugar, 500 ml Mustard Oil, 100 g Haldi)
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          items: [
            { productId: pId("RICE-KOLAM"), unitId: kgId, unitQty: "1.5" },
            { productId: pId("SUGAR-LOOSE"), unitId: kgId, unitQty: "0.75" },
            { productId: pId("OIL-SARSON"), unitId: lId, unitQty: "0.5" },
            { productId: pId("SPICE-HALDI"), unitId: kgId, unitQty: "0.1" },
          ],
          payments: [{ paymentMethod: "UPI", amount: "244.50", referenceNumber: "UPI-91204" }],
        },
      }),
      "Sale 2 loose weight UPI",
    );

    // Sale 3: Walk-in Split Cash + UPI Sale (Atta 5kg, Surf Excel, Vim, Colgate, Lays)
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          items: [
            { productId: pId("AASH-ATTA-5KG"), unitId: pktId, unitQty: "1" },
            { productId: pId("SURF-EASY-1KG"), unitId: pktId, unitQty: "1" },
            { productId: pId("VIM-BAR-300"), unitId: pcsId, unitQty: "2" },
            { productId: pId("COLG-ST-100"), unitId: pcsId, unitQty: "1" },
            { productId: pId("LAYS-SALT-10"), unitId: pktId, unitQty: "3" },
          ],
          payments: [
            { paymentMethod: "CASH", amount: "200.00" },
            { paymentMethod: "UPI", amount: "361.00", referenceNumber: "UPI-91208" },
          ],
        },
      }),
      "Sale 3 split",
    );

    // Sale 4: Sunita Patil Udhaar + Partial Cash
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custSunita.id,
          items: [
            { productId: pId("RICE-INDRA"), unitId: kgId, unitQty: "5" },
            { productId: pId("DAL-TOOR-1"), unitId: kgId, unitQty: "2" },
            { productId: pId("OIL-SHENG"), unitId: lId, unitQty: "2" },
            { productId: pId("EVR-GARAM-100"), unitId: pktId, unitQty: "1" },
          ],
          payments: [{ paymentMethod: "CASH", amount: "200.00" }],
          creditAmount: "994.00",
        },
      }),
      "Sale 4 Sunita Udhaar",
    );

    // Sale 5: Rajesh Kulkarni full Udhaar
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custRajesh.id,
          items: [
            { productId: pId("ATTA-SHARBATI"), unitId: kgId, unitQty: "10" },
            { productId: pId("DAL-MOONG"), unitId: kgId, unitQty: "2" },
            { productId: pId("POHA-THICK"), unitId: kgId, unitQty: "2" },
          ],
          payments: [],
          creditAmount: "784.00",
        },
      }),
      "Sale 5 Rajesh Udhaar",
    );

    // Sale 6: Prakash Hotel Bulk Monthly Ration (split UPI + Udhaar)
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custHotel.id,
          items: [
            { productId: pId("RICE-KOLAM"), unitId: kgId, unitQty: "25" },
            { productId: pId("CHANA-KABULI"), unitId: kgId, unitQty: "8" },
            { productId: pId("OIL-SARSON"), unitId: lId, unitQty: "10" },
            { productId: pId("NUT-SHENG"), unitId: kgId, unitQty: "5" },
          ],
          payments: [{ paymentMethod: "UPI", amount: "2000.00", referenceNumber: "UPI-HOTEL-01" }],
          creditAmount: "3225.00",
        },
      }),
      "Sale 6 Prakash Hotel",
    );

    // Sale 7: Sandeep More Udhaar near credit limit
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custSandeep.id,
          items: [
            { productId: pId("DRY-BADAM"), unitId: kgId, unitQty: "2" },
            { productId: pId("TEA-RED-250"), unitId: pktId, unitQty: "2" },
          ],
          payments: [],
          creditAmount: "1930.00",
        },
      }),
      "Sale 7 Sandeep Udhaar",
    );

    // Sale 8: Anjali Joshi Udhaar + Repayment (leaves partial ₹250 balance)
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custAnjali.id,
          items: [
            { productId: pId("RICE-INDRA"), unitId: kgId, unitQty: "5" },
            { productId: pId("MD-DAHI-400"), unitId: pcsId, unitQty: "2" },
            { productId: pId("PARLE-G-10"), unitId: pktId, unitQty: "5" },
          ],
          payments: [],
          creditAmount: "574.00",
        },
      }),
      "Sale 8 Anjali Udhaar",
    );

    assertOk(
      await api(`/api/v1/customers/${custAnjali.id}/payments`, {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          amount: "574.00",
          paymentMethod: "UPI",
          referenceNumber: "UPI-ANJALI-SETTLE",
          notes: "Full khata settled via PhonePe",
        },
      }),
      "Repayment Anjali",
    );

    // Sale 9: Kavita Deshpande small Udhaar + 2 Held Bills for Quick Sell / POS Resume demo
    assertOk(
      await api("/api/v1/sales", {
        method: "POST",
        cookie,
        idempotent: true,
        body: {
          action: "COMPLETE",
          customerId: custKavita.id,
          items: [
            { productId: pId("KURKURE-20"), unitId: pktId, unitQty: "4" },
            { productId: pId("GOODDAY-10"), unitId: pktId, unitQty: "6" },
            { productId: pId("LIFE-SOAP-125"), unitId: pcsId, unitQty: "2" },
          ],
          payments: [],
          creditAmount: "212.00",
        },
      }),
      "Sale 9 Kavita Udhaar",
    );

    await api("/api/v1/sales", {
      method: "POST",
      cookie,
      idempotent: true,
      body: {
        action: "HOLD",
        customerId: custSunita.id,
        notes: "Sunita Tai went to bring carry bag",
        items: [
          { productId: pId("SUGAR-LOOSE"), unitId: kgId, unitQty: "2" },
          { productId: pId("PARLE-G-10"), unitId: pktId, unitQty: "4" },
        ],
      },
    });
  }

  // 8. Operating Expenses (if none recorded yet)
  const expList = assertOk(
    await api("/api/v1/expenses?pageSize=20", { cookie }),
    "List expenses",
  );
  if ((expList.items ?? []).length === 0) {
    const expCats = assertOk(
      await api("/api/v1/expense-categories", { cookie }),
      "List expense categories",
    );
    const catIdBy = (substr) => {
      const f = expCats.find((c) => c.name.toLowerCase().includes(substr.toLowerCase()));
      if (!f) throw new Error(`Missing expense category ${substr}`);
      return f.id;
    };
    const todayIso = new Date().toISOString().slice(0, 10);
    const expenseSeeds = [
      {
        categoryId: catIdBy("rent"),
        amount: "12000.00",
        paymentMethod: "BANK_TRANSFER",
        payeeName: "Patwardhan Estates (Shop Rent)",
        referenceNumber: "NEFT-RENT-DEC",
        expenseDate: todayIso,
        notes: "Monthly shop rent — Ground Floor MG Road",
      },
      {
        categoryId: catIdBy("electricity"),
        amount: "2450.00",
        paymentMethod: "UPI",
        payeeName: "MSEDCL Mahavitaran",
        referenceNumber: "UPI-MSEB-8812",
        expenseDate: todayIso,
        notes: "Deep freezer + counter electricity bill",
      },
      {
        categoryId: catIdBy("transportation"),
        amount: "450.00",
        paymentMethod: "CASH",
        payeeName: "Raju Tempo & Hamali",
        expenseDate: todayIso,
        notes: "APMC rice & atta sack loading/delivery",
      },
      {
        categoryId: catIdBy("packaging"),
        amount: "680.00",
        paymentMethod: "CASH",
        payeeName: "Mahalaxmi Plastic Mart",
        expenseDate: todayIso,
        notes: "250g / 500g / 1kg loose packing pouches & rolls",
      },
      {
        categoryId: catIdBy("maintenance"),
        amount: "240.00",
        paymentMethod: "CASH",
        payeeName: "Shop Tea & Cleaning Supplies",
        expenseDate: todayIso,
        notes: "Staff tea & counter phenyl/cloth",
      },
    ];
    for (const ex of expenseSeeds) {
      assertOk(
        await api("/api/v1/expenses", { method: "POST", cookie, idempotent: true, body: ex }),
        `Create expense ${ex.payeeName}`,
      );
    }
  }

  // 9. Verify 7-Point Financial & Inventory Integrity
  const recon = assertOk(
    await api("/api/v1/finance/reconciliation", { cookie }),
    "Verify 7-invariant reconciliation",
  );
  console.log(
    JSON.stringify(
      {
        seededProducts: prodBySku.size,
        newlyAddedProducts: newlyCreatedSkus.length,
        suppliers: supByName.size,
        customers: custByName.size,
        reconciliationOk: recon.ok,
        passedCount: `${recon.passedCount}/${recon.totalChecks}`,
        checks: recon.checks.map((c) => `${c.label}: ${c.passed ? "PASS" : "FAIL"}`),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
