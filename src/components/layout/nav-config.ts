import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  BookOpen,
  Boxes,
  LayoutDashboard,
  Mic,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Truck,
  Wallet,
  Zap,
} from "lucide-react";
import type { TranslationCatalog } from "@/i18n";
import type { Permission } from "@/modules/auth/permissions";

export type NavKey = keyof Omit<TranslationCatalog["nav"], "more">;

export interface NavItemConfig {
  key: NavKey;
  href: string;
  icon: LucideIcon;
  enabled: boolean;
  requiredPermission?: Permission;
}

export const NAV_ITEMS: ReadonlyArray<NavItemConfig> = [
  { key: "dashboard", href: "/", icon: LayoutDashboard, enabled: true },
  { key: "quickEntry", href: "/quick-entry", icon: Zap, enabled: true },
  { key: "pos", href: "/pos", icon: ShoppingCart, enabled: true, requiredPermission: "pos:sell" },
  {
    key: "onlineOrders",
    href: "/orders",
    icon: ShoppingBag,
    enabled: true,
    requiredPermission: "pos:sell",
  },
  {
    key: "recommendations",
    href: "/recommendations",
    icon: Sparkles,
    enabled: true,
    requiredPermission: "product:write",
  },
  { key: "sales", href: "/sales", icon: Receipt, enabled: true, requiredPermission: "pos:sell" },
  {
    key: "customers",
    href: "/customers",
    icon: BookOpen,
    enabled: true,
    requiredPermission: "customer:read_write",
  },
  {
    key: "products",
    href: "/products",
    icon: Package,
    enabled: true,
    requiredPermission: "product:read",
  },
  {
    key: "inventory",
    href: "/inventory",
    icon: Boxes,
    enabled: true,
    requiredPermission: "product:read",
  },
  {
    key: "purchases",
    href: "/purchases",
    icon: Truck,
    enabled: true,
    requiredPermission: "purchase:write",
  },
  {
    key: "expenses",
    href: "/expenses",
    icon: Wallet,
    enabled: true,
    requiredPermission: "expense:write",
  },
  {
    key: "voice",
    href: "/voice",
    icon: Mic,
    enabled: true,
  },
  {
    key: "reports",
    href: "/reports",
    icon: BarChart3,
    enabled: true,
    requiredPermission: "product:read",
  },
  {
    key: "staff",
    href: "/staff",
    icon: ShieldCheck,
    enabled: true,
    requiredPermission: "staff:manage",
  },
  {
    key: "settings",
    href: "/settings",
    icon: Settings,
    enabled: true,
    requiredPermission: "store:settings",
  },
];
