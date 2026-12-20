"use client";

import { Database, ShieldCheck, Store } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocale } from "@/i18n/locale-provider";

export function HomeStatusCard({ appName }: { appName: string }) {
  const { t } = useLocale();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{t.home.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t.home.subtitle}</p>
        </div>
        <Badge variant="default">{t.app.phaseBadge}</Badge>
      </div>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-navy text-primary">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle className="text-navy">{appName}</CardTitle>
              <CardDescription>{t.home.statusTitle}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>{t.home.statusNote}</p>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-md border border-border bg-background p-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <p className="font-semibold text-navy">60:30:10 UI & i18n Ready</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  English, हिन्दी, मराठी · ₹ en-IN · Asia/Kolkata
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-md border border-border bg-background p-3">
              <Database className="mt-0.5 h-5 w-5 shrink-0 text-navy" aria-hidden="true" />
              <div>
                <p className="font-semibold text-navy">{t.home.nextStepTitle}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t.home.nextStepBody}</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
