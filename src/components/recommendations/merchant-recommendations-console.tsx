"use client";

import * as React from "react";
import {
  BarChart3,
  Link2,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type {
  MerchantProductRelationDto,
  MerchantRecommendationRuleDto,
  RecommendationAnalyticsDto,
} from "@/modules/recommendations/analytics.service";
import type {
  ProductRelationType,
  RecommendationRuleAction,
  RecommendationType,
  StoreRecommendationSettings,
} from "@/modules/recommendations/types";

const SECTION_LABELS: Record<RecommendationType, { title: string; desc: string }> = {
  SIMILAR_PRODUCTS: {
    title: "Similar Products",
    desc: "Competing brands & pack sizes on product pages",
  },
  FREQUENTLY_BOUGHT_TOGETHER: {
    title: "Frequently Bought Together",
    desc: "Complementary items shown alongside a product",
  },
  COMPLETE_YOUR_BASKET: {
    title: "Complete Your Basket",
    desc: "Cart add-on suggestions excluding items already in cart",
  },
  BUY_AGAIN: {
    title: "Buy Again",
    desc: "Repeat-order reminders for signed-in customers",
  },
  POPULAR_IN_STORE: {
    title: "Popular in This Store",
    desc: "Store best sellers & verified trending picks",
  },
  PERSONALIZED: {
    title: "Recommended For You",
    desc: "Hybrid mix of browsing, basket, and order signals",
  },
};

const ALL_TYPES: RecommendationType[] = [
  "SIMILAR_PRODUCTS",
  "FREQUENTLY_BOUGHT_TOGETHER",
  "COMPLETE_YOUR_BASKET",
  "BUY_AGAIN",
  "POPULAR_IN_STORE",
  "PERSONALIZED",
];

type TabKey = "analytics" | "sections" | "rules" | "relations";

interface ProductOption {
  id: string;
  name: string;
}

interface MerchantRecommendationsConsoleProps {
  storeName: string;
  canEditConfig: boolean;
  canEditRelations: boolean;
  canViewAnalytics: boolean;
  products: ProductOption[];
  initialSettings: StoreRecommendationSettings;
  initialLastComputedAt: string | null;
  initialCounts: {
    activeRules: number;
    relations: number;
    popularityProducts: number;
    coPurchasePairs: number;
  };
  initialRules: MerchantRecommendationRuleDto[];
  initialRelations: MerchantProductRelationDto[];
  initialAnalytics: RecommendationAnalyticsDto | null;
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function MerchantRecommendationsConsole({
  storeName,
  canEditConfig,
  canEditRelations,
  canViewAnalytics,
  products,
  initialSettings,
  initialLastComputedAt,
  initialCounts,
  initialRules,
  initialRelations,
  initialAnalytics,
}: MerchantRecommendationsConsoleProps) {
  const { toast } = useToast();
  const [tab, setTab] = React.useState<TabKey>(canViewAnalytics ? "analytics" : "sections");
  const [settings, setSettings] = React.useState<StoreRecommendationSettings>(initialSettings);
  const [lastComputedAt, setLastComputedAt] = React.useState<string | null>(initialLastComputedAt);
  const [counts, setCounts] = React.useState(initialCounts);
  const [rules, setRules] = React.useState<MerchantRecommendationRuleDto[]>(initialRules);
  const [relations, setRelations] = React.useState<MerchantProductRelationDto[]>(initialRelations);
  const [analytics, setAnalytics] = React.useState<RecommendationAnalyticsDto | null>(
    initialAnalytics,
  );

  const [savingConfig, setSavingConfig] = React.useState(false);
  const [recomputing, setRecomputing] = React.useState(false);

  // Rule form state
  const [ruleAction, setRuleAction] = React.useState<RecommendationRuleAction>("PIN");
  const [ruleType, setRuleType] = React.useState<string>("");
  const [ruleTargetId, setRuleTargetId] = React.useState(products[0]?.id ?? "");
  const [ruleSourceId, setRuleSourceId] = React.useState("");
  const [rulePriority, setRulePriority] = React.useState("10");
  const [ruleNote, setRuleNote] = React.useState("");
  const [addingRule, setAddingRule] = React.useState(false);

  // Relation form state
  const [relSourceId, setRelSourceId] = React.useState(products[0]?.id ?? "");
  const [relTargetId, setRelTargetId] = React.useState(products[1]?.id ?? "");
  const [relType, setRelType] = React.useState<ProductRelationType>("COMPLEMENTARY");
  const [addingRel, setAddingRel] = React.useState(false);

  function toggleType(type: RecommendationType) {
    setSettings((prev) => {
      const exists = prev.enabledTypes.includes(type);
      return {
        ...prev,
        enabledTypes: exists
          ? prev.enabledTypes.filter((t) => t !== type)
          : [...prev.enabledTypes, type],
      };
    });
  }

  async function handleSaveConfig() {
    setSavingConfig(true);
    try {
      const res = await fetch("/api/v1/recommendations/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabledTypes: settings.enabledTypes,
          maxItemsPerSection: settings.maxItemsPerSection,
          lookbackDays: settings.lookbackDays,
          minPairCount: settings.minPairCount,
          minLift: settings.minLift,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not save settings",
          description: json?.error?.message ?? "Please check your inputs.",
          variant: "destructive",
        });
        return;
      }
      setSettings(json.data.settings);
      toast({ title: "Smart Suggestions updated" });
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleRecompute() {
    setRecomputing(true);
    try {
      const res = await fetch("/api/v1/recommendations/recompute", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Refresh skipped",
          description: json?.error?.message ?? "Try again in a minute.",
          variant: "destructive",
        });
        return;
      }
      setLastComputedAt(new Date().toISOString());
      setCounts((prev) => ({
        ...prev,
        popularityProducts: json.data?.popularity?.computedProducts ?? prev.popularityProducts,
        coPurchasePairs: json.data?.coPurchase?.savedPairs ?? prev.coPurchasePairs,
      }));
      if (canViewAnalytics) {
        const aRes = await fetch("/api/v1/recommendations/analytics", { cache: "no-store" });
        const aJson = await aRes.json();
        if (aRes.ok && aJson.ok) setAnalytics(aJson.data);
      }
      toast({
        title: "Suggestions refreshed",
        description: "Updated best sellers, pairs, and similar items from latest orders.",
      });
    } finally {
      setRecomputing(false);
    }
  }

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleTargetId) return;
    setAddingRule(true);
    try {
      const res = await fetch("/api/v1/recommendations/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: ruleAction,
          recommendationType: ruleType ? (ruleType as RecommendationType) : null,
          targetProductId: ruleTargetId,
          sourceProductId: ruleSourceId || null,
          priority: Math.max(0, Math.min(1000, Number(rulePriority) || 10)),
          note: ruleNote.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not add rule",
          description: json?.error?.message ?? "Check selected products.",
          variant: "destructive",
        });
        return;
      }
      setRules((prev) => [json.data, ...prev]);
      setRuleNote("");
      toast({ title: `${ruleAction} rule saved` });
    } finally {
      setAddingRule(false);
    }
  }

  async function handleDeleteRule(id: string) {
    const res = await fetch(`/api/v1/recommendations/rules/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast({ title: "Could not delete rule", variant: "destructive" });
      return;
    }
    setRules((prev) => prev.filter((r) => r.id !== id));
    toast({ title: "Rule removed" });
  }

  async function handleAddRelation(e: React.FormEvent) {
    e.preventDefault();
    if (!relSourceId || !relTargetId) return;
    setAddingRel(true);
    try {
      const res = await fetch("/api/v1/recommendations/relations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceProductId: relSourceId,
          targetProductId: relTargetId,
          relationType: relType,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not save pair",
          description: json?.error?.message ?? "Pick two different products.",
          variant: "destructive",
        });
        return;
      }
      setRelations((prev) => [json.data, ...prev.filter((x) => x.id !== json.data.id)]);
      toast({ title: "Manual product pair saved" });
    } finally {
      setAddingRel(false);
    }
  }

  async function handleDeleteRelation(id: string) {
    const res = await fetch(`/api/v1/recommendations/relations/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast({ title: "Could not delete pair", variant: "destructive" });
      return;
    }
    setRelations((prev) => prev.filter((r) => r.id !== id));
    toast({ title: "Pair removed" });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#16B8A6]" aria-hidden="true" />
            <h1 className="text-lg font-bold text-[#172B4D] sm:text-xl">
              Smart Product Suggestions
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-600 sm:text-sm">
            Control online store carousels, pin or hide items, link pairs, and track results for{" "}
            <span className="font-semibold text-[#172B4D]">{storeName}</span>.
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Last refreshed:{" "}
            {lastComputedAt ? new Date(lastComputedAt).toLocaleString("en-IN") : "Not run yet"} ·{" "}
            {counts.popularityProducts} ranked items · {counts.coPurchasePairs} pairs ·{" "}
            {counts.activeRules} active rules
          </p>
        </div>

        {canEditConfig ? (
          <Button
            type="button"
            onClick={() => void handleRecompute()}
            disabled={recomputing}
            className="gap-2 bg-[#16B8A6] text-white hover:bg-[#139c8d]"
          >
            <RefreshCw className={`h-4 w-4 ${recomputing ? "animate-spin" : ""}`} aria-hidden="true" />
            {recomputing ? "Refreshing..." : "Refresh Suggestions"}
          </Button>
        ) : null}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {canViewAnalytics ? (
          <button
            type="button"
            onClick={() => setTab("analytics")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm ${
              tab === "analytics"
                ? "bg-[#172B4D] text-white"
                : "bg-white text-[#172B4D] hover:bg-slate-100"
            }`}
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
            Performance
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setTab("sections")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm ${
            tab === "sections"
              ? "bg-[#172B4D] text-white"
              : "bg-white text-[#172B4D] hover:bg-slate-100"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Sections &amp; Rules
        </button>
        <button
          type="button"
          onClick={() => setTab("rules")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm ${
            tab === "rules"
              ? "bg-[#172B4D] text-white"
              : "bg-white text-[#172B4D] hover:bg-slate-100"
          }`}
        >
          <Pin className="h-4 w-4" aria-hidden="true" />
          Pin &amp; Exclude ({rules.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("relations")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm ${
            tab === "relations"
              ? "bg-[#172B4D] text-white"
              : "bg-white text-[#172B4D] hover:bg-slate-100"
          }`}
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
          Manual Pairs ({relations.length})
        </button>
      </div>

      {/* Analytics Tab */}
      {tab === "analytics" && analytics ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Views Shown</div>
              <div className="mt-1 text-2xl font-bold text-[#172B4D]">
                {analytics.summary.impressions}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {analytics.summary.uniqueVisitors} visitors
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Clicks / CTR</div>
              <div className="mt-1 text-2xl font-bold text-[#172B4D]">
                {analytics.summary.clicks}
              </div>
              <div className="mt-0.5 text-[11px] text-[#16B8A6]">
                CTR {pct(analytics.summary.ctr)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Added to Cart</div>
              <div className="mt-1 text-2xl font-bold text-[#172B4D]">
                {analytics.summary.attributedCartAdds}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                ATC {pct(analytics.summary.addToCartRate)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Attributed Revenue</div>
              <div className="mt-1 text-2xl font-bold text-[#172B4D]">
                ₹{analytics.summary.attributedRevenue.toFixed(2)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {analytics.summary.attributedOrders} order(s) · AOV ₹
                {analytics.summary.attributedAov.toFixed(0)}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            {analytics.disclaimer}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="mb-3 text-sm font-bold text-[#172B4D]">Performance by Section (30d)</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Section</th>
                    <th className="py-2 px-2 text-right font-semibold">Shown</th>
                    <th className="py-2 px-2 text-right font-semibold">Clicks</th>
                    <th className="py-2 px-2 text-right font-semibold">CTR</th>
                    <th className="py-2 px-2 text-right font-semibold">Cart Adds</th>
                    <th className="py-2 pl-2 text-right font-semibold">Attributed Rev.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.byType.map((row) => (
                    <tr key={row.type}>
                      <td className="py-2 pr-3 font-medium text-[#172B4D]">
                        {SECTION_LABELS[row.type]?.title ?? row.type}
                      </td>
                      <td className="py-2 px-2 text-right">{row.impressions}</td>
                      <td className="py-2 px-2 text-right">{row.clicks}</td>
                      <td className="py-2 px-2 text-right">{pct(row.ctr)}</td>
                      <td className="py-2 px-2 text-right">{row.cartAdds}</td>
                      <td className="py-2 pl-2 text-right font-semibold">
                        ₹{row.attributedRevenue.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="mb-3 text-sm font-bold text-[#172B4D]">
              Top Bought-Together Pairs
            </h2>
            {analytics.topPairs.length === 0 ? (
              <p className="text-xs text-slate-500">
                No verified pairs yet. Complete more multi-item bills or add manual pairs in the{" "}
                <span className="font-semibold">Manual Pairs</span> tab.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Product Pair</th>
                      <th className="py-2 px-2 text-right font-semibold">Bills</th>
                      <th className="py-2 px-2 text-right font-semibold">Confidence</th>
                      <th className="py-2 pl-2 text-right font-semibold">Lift</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.topPairs.map((pair) => (
                      <tr key={`${pair.sourceProductId}-${pair.targetProductId}`}>
                        <td className="py-2 pr-3 font-medium text-[#172B4D]">
                          {pair.sourceName} + {pair.targetName}
                        </td>
                        <td className="py-2 px-2 text-right">{pair.pairCount}</td>
                        <td className="py-2 px-2 text-right">{pct(pair.confidence)}</td>
                        <td className="py-2 pl-2 text-right">{pair.lift.toFixed(2)}x</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Sections & Thresholds Tab */}
      {tab === "sections" ? (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="space-y-2.5">
            <h2 className="text-sm font-bold text-[#172B4D]">Storefront Carousels</h2>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {ALL_TYPES.map((type) => {
                const enabled = settings.enabledTypes.includes(type);
                const meta = SECTION_LABELS[type];
                return (
                  <label
                    key={type}
                    className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3 ${
                      enabled
                        ? "border-[#16B8A6] bg-[#16B8A6]/5"
                        : "border-slate-200 bg-slate-50/70"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#172B4D]">{meta.title}</div>
                      <div className="text-xs text-slate-600">{meta.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={!canEditConfig}
                      onChange={() => toggleType(type)}
                      className="mt-1 h-4 w-4 accent-[#16B8A6]"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 pt-2 sm:grid-cols-4">
            <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
              <span>Items per section</span>
              <Input
                type="number"
                min={1}
                max={24}
                disabled={!canEditConfig}
                value={settings.maxItemsPerSection}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    maxItemsPerSection: Math.max(1, Math.min(24, Number(e.target.value) || 8)),
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
              <span>History window (days)</span>
              <Input
                type="number"
                min={7}
                max={365}
                disabled={!canEditConfig}
                value={settings.lookbackDays}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    lookbackDays: Math.max(7, Math.min(365, Number(e.target.value) || 90)),
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
              <span>Min bills per pair</span>
              <Input
                type="number"
                min={1}
                max={100}
                disabled={!canEditConfig}
                value={settings.minPairCount}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    minPairCount: Math.max(1, Math.min(100, Number(e.target.value) || 2)),
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
              <span>Min lift</span>
              <Input
                type="number"
                step="0.1"
                min={0.5}
                max={50}
                disabled={!canEditConfig}
                value={settings.minLift}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    minLift: Math.max(0.5, Math.min(50, Number(e.target.value) || 1.1)),
                  }))
                }
              />
            </label>
          </div>

          {canEditConfig ? (
            <div className="pt-2">
              <Button
                type="button"
                onClick={() => void handleSaveConfig()}
                disabled={savingConfig}
                className="bg-[#172B4D] text-white hover:bg-[#10203a]"
              >
                {savingConfig ? "Saving..." : "Save Settings"}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Only the store owner can modify section toggles and thresholds.
            </p>
          )}
        </div>
      ) : null}

      {/* Pin & Exclude Rules Tab */}
      {tab === "rules" ? (
        <div className="space-y-4">
          {canEditConfig ? (
            <form
              onSubmit={(e) => void handleAddRule(e)}
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-3"
            >
              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Action</span>
                <select
                  value={ruleAction}
                  onChange={(e) => setRuleAction(e.target.value as RecommendationRuleAction)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  <option value="PIN">Pin to Top</option>
                  <option value="PROMOTE">Boost Rank</option>
                  <option value="EXCLUDE">Hide / Exclude</option>
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Target Product</span>
                <select
                  value={ruleTargetId}
                  onChange={(e) => setRuleTargetId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Section (optional)</span>
                <select
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  <option value="">All Sections</option>
                  {ALL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SECTION_LABELS[t].title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>When Viewing Product (optional)</span>
                <select
                  value={ruleSourceId}
                  onChange={(e) => setRuleSourceId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  <option value="">Any Product</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Priority (lower = first)</span>
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  value={rulePriority}
                  onChange={(e) => setRulePriority(e.target.value)}
                />
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Note (optional)</span>
                <Input
                  placeholder="e.g. Festive promo"
                  value={ruleNote}
                  onChange={(e) => setRuleNote(e.target.value)}
                />
              </label>

              <div className="sm:col-span-2 lg:col-span-3">
                <Button
                  type="submit"
                  disabled={addingRule || !ruleTargetId}
                  className="bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                >
                  {addingRule ? "Saving..." : "Add Rule"}
                </Button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            {rules.length === 0 ? (
              <p className="text-xs text-slate-500">
                No pin, boost, or exclude rules configured yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={
                            r.action === "EXCLUDE"
                              ? "border-red-200 bg-red-50 text-red-700"
                              : r.action === "PIN"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-blue-200 bg-blue-50 text-blue-800"
                          }
                        >
                          {r.action}
                        </Badge>
                        <span className="font-semibold text-[#172B4D]">{r.targetProductName}</span>
                        <span className="text-xs text-slate-500">
                          {r.recommendationType
                            ? SECTION_LABELS[r.recommendationType].title
                            : "All sections"}
                          {r.sourceProductName ? ` · on ${r.sourceProductName}` : ""}
                        </span>
                      </div>
                      {r.note ? <p className="text-xs text-slate-500">{r.note}</p> : null}
                    </div>
                    {canEditConfig ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleDeleteRule(r.id)}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Manual Product Relations Tab */}
      {tab === "relations" ? (
        <div className="space-y-4">
          {canEditRelations ? (
            <form
              onSubmit={(e) => void handleAddRelation(e)}
              className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-3"
            >
              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>When Customer Views</span>
                <select
                  value={relSourceId}
                  onChange={(e) => setRelSourceId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Also Suggest</span>
                <select
                  value={relTargetId}
                  onChange={(e) => setRelTargetId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-semibold text-[#172B4D]">
                <span>Pair Type</span>
                <select
                  value={relType}
                  onChange={(e) => setRelType(e.target.value as ProductRelationType)}
                  className="h-10 w-full rounded-md border border-input bg-white px-2.5 text-sm"
                >
                  <option value="COMPLEMENTARY">Bought Together (Add-on)</option>
                  <option value="SIMILAR">Similar Alternative</option>
                  <option value="PROMOTIONAL">Promotional Link</option>
                </select>
              </label>

              <div className="sm:col-span-3">
                <Button
                  type="submit"
                  disabled={addingRel || !relSourceId || !relTargetId}
                  className="bg-[#16B8A6] text-white hover:bg-[#139c8d]"
                >
                  {addingRel ? "Saving..." : "Save Pair"}
                </Button>
              </div>
            </form>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            {relations.length === 0 ? (
              <p className="text-xs text-slate-500">
                No manual pairs saved yet. Link products like Tea → Biscuits for immediate
                suggestions.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {relations.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#172B4D]">{r.sourceProductName}</span>
                      <span className="text-slate-400">→</span>
                      <span className="font-semibold text-[#172B4D]">{r.targetProductName}</span>
                      <Badge variant="outline" className="text-[11px]">
                        {r.relationType}
                      </Badge>
                    </div>
                    {canEditRelations ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleDeleteRelation(r.id)}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
