"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Download, LogOut, Menu, Mic, Store, Zap } from "lucide-react";
import { usePwaInstall } from "@/components/pwa/pwa-install-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/locale-provider";
import { SUPPORTED_LOCALES } from "@/i18n/types";
import { cn } from "@/lib/utils";

interface TopbarProps {
  appName: string;
  onOpenMobileMenu: () => void;
  user?: {
    fullName: string;
    role: string;
  };
}

export function Topbar({ appName, onOpenMobileMenu, user }: TopbarProps) {
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  const { canInstall, promptInstall } = usePwaInstall();
  const [loggingOut, setLoggingOut] = React.useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/v1/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-3 border-b border-border bg-card px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label={t.app.menu}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background text-navy hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:hidden"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex min-w-0 items-center gap-2 md:hidden">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-navy text-primary">
            <Store className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="truncate text-sm font-bold text-navy">{appName}</span>
        </div>

        <span className="hidden items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-muted-foreground sm:inline-flex">
          <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
          {t.app.registerPending}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {canInstall ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void promptInstall()}
            className="h-8 border-[#16B8A6] bg-[#16B8A6]/10 px-2 text-xs font-semibold text-navy hover:bg-[#16B8A6]/20"
          >
            <Download className="h-3.5 w-3.5 text-[#16B8A6] sm:mr-1.5" />
            <span className="hidden sm:inline">Install App</span>
          </Button>
        ) : null}

        {user ? (
          <>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="hidden h-8 border-[#16B8A6]/40 text-xs text-navy md:inline-flex"
            >
              <Link href="/quick-entry">
                <Zap className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                <span>{t.nav.quickEntry}</span>
              </Link>
            </Button>

            <Button
              asChild
              variant="outline"
              size="sm"
              className="hidden h-8 border-[#16B8A6]/40 text-xs text-navy md:inline-flex"
            >
              <Link href="/voice">
                <Mic className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
                <span>{t.nav.voice}</span>
              </Link>
            </Button>
          </>
        ) : null}

        {user?.role === "OWNER" ? (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="hidden h-8 border-[#16B8A6]/40 text-xs text-navy sm:inline-flex"
          >
            <Link href="/stores">
              <Building2 className="mr-1.5 h-3.5 w-3.5 text-[#16B8A6]" />
              My Shops
            </Link>
          </Button>
        ) : null}

        <div
          role="group"
          aria-label={t.app.languageLabel}
          className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
        >
          {SUPPORTED_LOCALES.map((loc) => {
            const active = locale === loc.code;
            return (
              <button
                key={loc.code}
                type="button"
                onClick={() => setLocale(loc.code)}
                aria-pressed={active}
                title={loc.label}
                className={cn(
                  "rounded px-2 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  active
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-navy",
                )}
              >
                {loc.shortLabel}
              </button>
            );
          })}
        </div>

        {user ? (
          <div className="flex items-center gap-2 border-l border-border pl-2">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold leading-tight text-navy">{user.fullName}</p>
            </div>
            <Badge variant="accent" className="hidden sm:inline-flex">
              {user.role}
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-label={t.app.logout}
              title={t.app.logout}
              className="h-8 px-2"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden lg:inline">{t.app.logout}</span>
            </Button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
