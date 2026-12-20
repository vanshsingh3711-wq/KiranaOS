"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardDailyTrendPoint } from "@/modules/dashboard/dashboard.queries";

const emptySubscribe = () => () => {};
function useIsHydrated(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

const CHART_COLORS = ["#172B4D", "#16B8A6", "#2E5B9A", "#0D9488", "#64748B", "#94A3B8"];

function formatCompactInr(val: number): string {
  if (val >= 100_000) return `₹${(val / 100_000).toFixed(1)}L`;
  if (val >= 1000) return `₹${(val / 1000).toFixed(1)}k`;
  return `₹${val}`;
}

export function SalesProfitTrendChart({
  data,
  showProfit,
}: {
  data: DashboardDailyTrendPoint[];
  showProfit: boolean;
}) {
  const hydrated = useIsHydrated();
  if (!hydrated) {
    return <div className="h-64 w-full animate-pulse rounded-lg bg-[#F4F7FA]" />;
  }

  const hasAnyValues = data.some((d) => d.netSales !== 0 || (d.grossProfit ?? 0) !== 0);
  if (!hasAnyValues) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-border bg-[#F4F7FA] text-xs text-muted-foreground">
        No sales or profit activity recorded in this window yet.
      </div>
    );
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#475569" }} />
          <YAxis tickFormatter={formatCompactInr} tick={{ fontSize: 11, fill: "#475569" }} width={58} />
          <Tooltip
            formatter={(val) => [`₹${Number(val ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`]}
            contentStyle={{ borderRadius: "8px", borderColor: "#CBD5E1", fontSize: "12px" }}
          />
          <Legend wrapperStyle={{ fontSize: "12px" }} />
          <Bar dataKey="netSales" name="Net Sales (₹)" fill="#172B4D" radius={[4, 4, 0, 0]} />
          {showProfit ? (
            <Bar dataKey="grossProfit" name="Gross Profit (₹)" fill="#16B8A6" radius={[4, 4, 0, 0]} />
          ) : null}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BreakdownDonutChart({
  data,
  emptyMessage,
}: {
  data: Array<{ name: string; amount: number }>;
  emptyMessage: string;
}) {
  const hydrated = useIsHydrated();
  if (!hydrated) {
    return <div className="h-64 w-full animate-pulse rounded-lg bg-[#F4F7FA]" />;
  }

  const positive = data.filter((d) => d.amount > 0);
  if (positive.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-border bg-[#F4F7FA] text-xs text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={positive}
            dataKey="amount"
            nameKey="name"
            cx="50%"
            cy="48%"
            innerRadius={48}
            outerRadius={78}
            paddingAngle={2}
          >
            {positive.map((entry, idx) => (
              <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip
            formatter={(val) => `₹${Number(val ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
            contentStyle={{ borderRadius: "8px", borderColor: "#CBD5E1", fontSize: "12px" }}
          />
          <Legend wrapperStyle={{ fontSize: "12px" }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
