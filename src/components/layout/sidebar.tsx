"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Store } from "lucide-react";
import { NAV_ITEMS } from "@/components/layout/nav-config";
import { useLocale } from "@/i18n/locale-provider";
import { cn } from "@/lib/utils";
import type { Permission } from "@/modules/auth/permissions";

interface SidebarProps {
  appName: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  permissions?: ReadonlyArray<Permission>;
}

export function Sidebar({
  appName,
  collapsed,
  onToggleCollapse,
  permissions,
}: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useLocale();
  const [pendingState, setPendingState] = React.useState<{
    href: string;
    fromPathname: string;
  } | null>(null);
  const effectivePathname =
    pendingState && pendingState.fromPathname === pathname ? pendingState.href : pathname;

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (!item.requiredPermission || !permissions) {
      return true;
    }
    return permissions.includes(item.requiredPermission);
  });

  return (
    <aside
      aria-label="Primary navigation"
      className={cn(
        "hidden md:flex md:flex-col md:shrink-0 bg-navy text-navy-foreground border-r border-navy/80 transition-[width] duration-200",
        collapsed ? "w-[68px]" : "w-[240px]",
      )}
    >
      <div className="flex h-[52px] items-center justify-between border-b border-white/10 px-3">
        <Link
          href="/"
          className={cn(
            "flex items-center gap-2.5 rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            collapsed && "mx-auto",
          )}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Store className="h-4 w-4" aria-hidden="true" />
          </span>
          {!collapsed ? (
            <span className="truncate text-sm font-bold tracking-tight text-white">{appName}</span>
          ) : null}
        </Link>
        {!collapsed ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={t.app.collapseSidebar}
            className="rounded-md p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {collapsed ? (
        <div className="flex justify-center border-b border-white/10 py-2">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={t.app.expandSidebar}
            className="rounded-md p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-3">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const label = t.nav[item.key];
          const isActive =
            item.enabled &&
            (effectivePathname === item.href ||
              (item.href !== "/" && effectivePathname.startsWith(`${item.href}/`)));

          if (!item.enabled) {
            return (
              <div
                key={item.key}
                aria-disabled="true"
                title={`${label} (${t.app.comingSoon})`}
                className={cn(
                  "flex cursor-not-allowed items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium text-white/45",
                  collapsed && "justify-center px-2",
                )}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!collapsed ? <span className="truncate">{label}</span> : null}
                </span>
                {!collapsed ? (
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60">
                    {t.app.comingSoon}
                  </span>
                ) : null}
              </div>
            );
          }

          return (
            <Link
              key={item.key}
              href={item.href}
              prefetch={false}
              onMouseEnter={() => router.prefetch(item.href)}
              onFocus={() => router.prefetch(item.href)}
              onTouchStart={() => router.prefetch(item.href)}
              onClick={() => {
                if (item.href !== pathname) {
                  setPendingState({ href: item.href, fromPathname: pathname });
                }
              }}
              aria-current={isActive ? "page" : undefined}
              title={collapsed ? label : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                isActive
                  ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                  : "text-white/85 hover:bg-white/10 hover:text-white",
                collapsed && "justify-center px-2",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed ? <span className="truncate">{label}</span> : null}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
