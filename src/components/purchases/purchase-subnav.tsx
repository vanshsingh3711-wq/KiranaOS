"use client";

import Link from "next/link";
import { ClipboardList, FilePlus2, Receipt, Users } from "lucide-react";
import { useLocale } from "@/i18n/locale-provider";

type ActiveTab = "purchases" | "new" | "orders" | "suppliers";

export function PurchaseSubnav({ active }: { active: ActiveTab }) {
  const { t } = useLocale();

  const tabs = [
    { key: "purchases" as const, href: "/purchases", label: t.purchases.tabPurchases, icon: Receipt },
    {
      key: "new" as const,
      href: "/purchases/new",
      label: t.purchases.tabNewPurchase,
      icon: FilePlus2,
    },
    {
      key: "orders" as const,
      href: "/purchases/orders",
      label: t.purchases.tabOrders,
      icon: ClipboardList,
    },
    {
      key: "suppliers" as const,
      href: "/suppliers",
      label: t.purchases.tabSuppliers,
      icon: Users,
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-primary">{t.purchases.title}</h1>
        <p className="text-sm text-muted-foreground">{t.purchases.subtitle}</p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.key;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:bg-muted hover:text-primary"
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
