"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Download } from "lucide-react";
import { MobileNav } from "@/components/layout/mobile-nav";
import { NAV_ITEMS } from "@/components/layout/nav-config";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { usePwaInstall } from "@/components/pwa/pwa-install-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/i18n/locale-provider";
import { cn } from "@/lib/utils";
import type { Permission } from "@/modules/auth/permissions";

interface AppShellProps {
  appName: string;
  children: React.ReactNode;
  user?: {
    fullName: string;
    role: string;
    permissions: ReadonlyArray<Permission>;
  };
}

export function AppShell({ appName, children, user }: AppShellProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const pathname = usePathname();
  const { t } = useLocale();
  const { canInstall, promptInstall } = usePwaInstall();

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (!item.requiredPermission || !user?.permissions) {
      return true;
    }
    return user.permissions.includes(item.requiredPermission);
  });

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <Sidebar
        appName={appName}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((prev) => !prev)}
        permissions={user?.permissions}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          appName={appName}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          user={user ? { fullName: user.fullName, role: user.role } : undefined}
        />
        <main className="min-w-0 flex-1 px-3 py-4 pb-28 sm:px-4 md:px-6 md:py-6 md:pb-8">{children}</main>
      </div>

      <MobileNav permissions={user?.permissions} onOpenMore={() => setMobileMenuOpen(true)} />

      <Dialog open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogContent className="max-w-sm border-navy bg-navy text-navy-foreground">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2 pr-6">
              <DialogTitle className="text-white">{appName}</DialogTitle>
              {user ? (
                <Badge variant="accent" className="text-[10px]">
                  {user.role}
                </Badge>
              ) : null}
            </div>
            <DialogDescription className="text-white/70">
              {user ? `${user.fullName} · ${t.app.tagline}` : t.app.tagline}
            </DialogDescription>
          </DialogHeader>
          {canInstall ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void promptInstall()}
              className="w-full bg-[#16B8A6] text-white hover:bg-[#13a090]"
            >
              <Download className="mr-2 h-4 w-4" />
              Install KiranaOS App
            </Button>
          ) : null}
          <div className="max-h-[60vh] space-y-1 overflow-y-auto pr-1">
            {user?.role === "OWNER" ? (
              <Link
                href="/stores"
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium",
                  pathname === "/stores"
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "text-white/85 hover:bg-white/10 hover:text-white",
                )}
              >
                <Building2 className="h-4 w-4" aria-hidden="true" />
                <span>My Shops</span>
              </Link>
            ) : null}
            {visibleItems.map((item) => {
              const Icon = item.icon;
              const label = t.nav[item.key];
              const isActive =
                item.enabled &&
                (pathname === item.href ||
                  (item.href !== "/" && pathname.startsWith(`${item.href}/`)));

              if (!item.enabled) {
                return (
                  <div
                    key={item.key}
                    aria-disabled="true"
                    className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-white/45"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span>{label}</span>
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60">
                      {t.app.comingSoon}
                    </span>
                  </div>
                );
              }

              return (
                <Link
                  key={item.key}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium",
                    isActive
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-white/85 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
