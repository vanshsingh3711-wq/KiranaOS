import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PwaInstallProvider } from "@/components/pwa/pwa-install-provider";
import { Toaster } from "@/components/ui/toaster";
import { LocaleProvider } from "@/i18n/locale-provider";
import { DEFAULT_LOCALE, isSupportedLocale } from "@/i18n/types";
import "./globals.css";

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "KiranaOS";
const envLocale = process.env.NEXT_PUBLIC_DEFAULT_LOCALE;
const defaultLocale = isSupportedLocale(envLocale) ? envLocale : DEFAULT_LOCALE;

export const metadata: Metadata = {
  title: `${appName} — Kirana Store Management`,
  description: "Practical Indian kirana store management, POS, inventory, and accounting system.",
  applicationName: appName,
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: appName,
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#172B4D",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang={defaultLocale}>
      <body className="min-h-screen antialiased">
        <PwaInstallProvider>
          <LocaleProvider initialLocale={defaultLocale}>
            {children}
            <Toaster />
          </LocaleProvider>
        </PwaInstallProvider>
      </body>
    </html>
  );
}
