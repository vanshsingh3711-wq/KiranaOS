"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, Boxes, LayoutDashboard, Menu, Mic, ShoppingCart, Zap } from "lucide-react";
import { useLocale } from "@/i18n/locale-provider";
import { cn } from "@/lib/utils";
import type { Permission } from "@/modules/auth/permissions";

interface MobileNavProps {
  permissions?: ReadonlyArray<Permission>;
  onOpenMore: () => void;
}

export function MobileNav({ permissions, onOpenMore }: MobileNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useLocale();
  const [pendingState, setPendingState] = React.useState<{
    href: string;
    fromPathname: string;
  } | null>(null);
  const activePath =
    pendingState && pendingState.fromPathname === pathname ? pendingState.href : pathname;

  const canSell = !permissions || permissions.includes("pos:sell");
  const canCustomer = !permissions || permissions.includes("customer:read_write");

  const tabs = [
    {
      key: "home",
      href: "/",
      label: t.nav.dashboard,
      icon: LayoutDashboard,
      active: activePath === "/",
    },
    {
      key: "quick",
      href: "/quick-entry",
      label: t.nav.quickEntry,
      icon: Zap,
      active: activePath === "/quick-entry" || activePath.startsWith("/quick-entry/"),
    },
    canSell
      ? {
          key: "pos",
          href: "/pos",
          label: t.nav.pos,
          icon: ShoppingCart,
          active: activePath === "/pos" || activePath.startsWith("/pos/"),
        }
      : {
          key: "voice",
          href: "/voice",
          label: t.nav.voice,
          icon: Mic,
          active: activePath === "/voice" || activePath.startsWith("/voice/"),
        },
    canCustomer
      ? {
          key: "customers",
          href: "/customers",
          label: t.nav.customers.split("&")[0]?.trim() || t.nav.customers,
          icon: BookOpen,
          active: activePath === "/customers" || activePath.startsWith("/customers/"),
        }
      : {
          key: "inventory",
          href: "/inventory",
          label: t.nav.inventory,
          icon: Boxes,
          active: activePath === "/inventory" || activePath.startsWith("/inventory/"),
        },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-white/15 bg-[#172B4D] pb-[env(safe-area-inset-bottom)] text-white shadow-[0_-4px_16px_rgba(15,23,42,0.18)] md:hidden"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            prefetch={false}
            onMouseEnter={() => router.prefetch(tab.href)}
            onTouchStart={() => router.prefetch(tab.href)}
            onClick={() => {
              if (tab.href !== pathname) {
                setPendingState({ href: tab.href, fromPathname: pathname });
              }
            }}
            aria-current={tab.active ? "page" : undefined}
            className={cn(
              "relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B8A6]",
              tab.active ? "font-bold text-[#16B8A6]" : "text-white/80 hover:text-white",
            )}
          >
            {tab.active ? (
              <span
                aria-hidden="true"
                className="absolute top-0 h-0.5 w-8 rounded-b-full bg-[#16B8A6]"
              />
            ) : null}
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="max-w-full truncate">{tab.label}</span>
          </Link>
        );
      })}

      <button
        type="button"
        onClick={onOpenMore}
        className="flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium text-white/80 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B8A6]"
      >
        <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="max-w-full truncate">{t.nav.more}</span>
      </button>
    </nav>
  );
}
