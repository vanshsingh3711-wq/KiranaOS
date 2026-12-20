"use client";

import Link from "next/link";
import { ArrowRight, BarChart3, Download, FileSpreadsheet, Package, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocale } from "@/i18n/locale-provider";
import type { ReportDefinition } from "@/modules/reports/reports.queries";

const GROUP_META: Record<
  ReportDefinition["group"],
  { title: string; icon: typeof BarChart3; badge: string }
> = {
  FINANCIAL: {
    title: "Financial & Profitability",
    icon: BarChart3,
    badge: "Accounting",
  },
  SALES_PARTIES: {
    title: "Sales, Purchases & Party Ledgers",
    icon: Users,
    badge: "Transactions",
  },
  INVENTORY: {
    title: "Inventory, Ageing & Alerts",
    icon: Package,
    badge: "Stock",
  },
};

export function ReportsCenter({ reports }: { reports: ReportDefinition[] }) {
  const { t } = useLocale();
  const groups: ReportDefinition["group"][] = ["FINANCIAL", "SALES_PARTIES", "INVENTORY"];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{t.reports.centerTitle}</h1>
          <p className="text-sm text-muted-foreground">{t.reports.centerSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="border-[#16B8A6]/40 text-navy">
            <Link href="/reports/gst">GST Returns Prep (GSTR-1 / 3B)</Link>
          </Button>
          <Badge variant="outline" className="w-fit border-teal-200 bg-teal-50 text-[#0d9488]">
            {reports.length} report(s) available for your role
          </Badge>
        </div>
      </div>

      {groups.map((grp) => {
        const items = reports.filter((r) => r.group === grp);
        if (items.length === 0) return null;
        const meta = GROUP_META[grp];
        const Icon = meta.icon;

        return (
          <section key={grp} className="space-y-3">
            <div className="flex items-center gap-2">
              <Icon className="h-4 w-4 text-[#16B8A6]" />
              <h2 className="text-base font-semibold text-navy">{meta.title}</h2>
            </div>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {items.map((rep) => (
                <Card
                  key={rep.type}
                  className="flex flex-col justify-between border-border bg-white transition-shadow hover:shadow-md"
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 text-base text-navy">
                        <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#16B8A6]" />
                        {rep.title}
                      </CardTitle>
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">
                        {meta.badge}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-0">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {rep.description}
                    </p>
                    <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                      <Link href={rep.href}>
                        <Button
                          size="sm"
                          className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
                        >
                          Open Report
                          <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                        </Button>
                      </Link>
                      <a
                        href={`/api/v1/reports/${rep.type}/export`}
                        download
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-navy hover:bg-[#F4F7FA]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        CSV
                      </a>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
