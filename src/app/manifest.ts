import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "KiranaOS";

  return {
    name: `${appName} — Kirana Store Counter`,
    short_name: appName,
    description:
      "Fast mobile & desktop store management, quick billing, udhaar khata, stock ledger, and reports for Indian kirana shops.",
    start_url: "/quick-entry",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#F4F7FA",
    theme_color: "#172B4D",
    categories: ["business", "finance", "productivity"],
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
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Quick Sell",
        short_name: "Quick Sell",
        url: "/quick-entry",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Make Bill (POS)",
        short_name: "Make Bill",
        url: "/pos",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Customers & Udhaar",
        short_name: "Udhaar",
        url: "/customers",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Speak & Bill",
        short_name: "Voice",
        url: "/voice",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}
