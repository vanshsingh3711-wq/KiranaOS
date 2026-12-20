"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Search, ShieldCheck, Users } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/locale-provider";

export interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson: unknown;
  afterJson: unknown;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
    username: string;
    role: string;
  };
}

export interface AuditFiltersMeta {
  actors: Array<{ id: string; fullName: string; role: string }>;
  entityTypes: string[];
  actions: string[];
}

export function AuditConsole({
  initialItems,
  initialFilters,
  initialMeta,
  canManageStaff,
}: {
  initialItems: AuditLogRow[];
  initialFilters: AuditFiltersMeta;
  initialMeta: { page: number; pageSize: number; total: number; totalPages: number };
  canManageStaff: boolean;
}) {
  const { t } = useLocale();
  const [items, setItems] = React.useState<AuditLogRow[]>(initialItems);
  const [filters, setFilters] = React.useState<AuditFiltersMeta>(initialFilters);
  const [meta, setMeta] = React.useState(initialMeta);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const [action, setAction] = React.useState("");
  const [entityType, setEntityType] = React.useState("");
  const [actorUserId, setActorUserId] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  const loadLogs = React.useCallback(
    async (overrides?: {
      action?: string;
      entityType?: string;
      actorUserId?: string;
      from?: string;
      to?: string;
      search?: string;
      page?: number;
    }) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        const act = overrides?.action ?? action;
        const ent = overrides?.entityType ?? entityType;
        const usr = overrides?.actorUserId ?? actorUserId;
        const fd = overrides?.from ?? fromDate;
        const td = overrides?.to ?? toDate;
        const sr = overrides?.search ?? search;
        const pg = overrides?.page ?? 1;

        if (act) qs.set("action", act);
        if (ent) qs.set("entityType", ent);
        if (usr) qs.set("actorUserId", usr);
        if (fd) qs.set("from", fd);
        if (td) qs.set("to", td);
        if (sr.trim()) qs.set("search", sr.trim());
        qs.set("page", String(pg));

        const res = await fetch(`/api/v1/audit-logs?${qs.toString()}`);
        const json = await res.json();
        if (res.ok && json.ok) {
          setItems(json.data.items);
          setFilters(json.data.filters);
          setMeta(json.meta);
        }
      } finally {
        setLoading(false);
      }
    },
    [action, entityType, actorUserId, fromDate, toDate, search],
  );

  return (
    <div className="space-y-5">
      {canManageStaff ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
          <Link
            href="/staff"
            className="inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium text-navy hover:bg-[#F4F7FA]"
          >
            <Users className="h-4 w-4 text-[#16B8A6]" />
            {t.staff.title}
          </Link>
          <Link
            href="/audit"
            className="inline-flex items-center gap-2 rounded-lg bg-[#16B8A6] px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs"
          >
            <ShieldCheck className="h-4 w-4" />
            {t.audit.tabLink}
          </Link>
        </div>
      ) : null}

      <div>
        <h1 className="text-2xl font-bold tracking-tight text-navy">{t.audit.title}</h1>
        <p className="text-sm text-muted-foreground">{t.audit.subtitle}</p>
      </div>

      {/* Filters */}
      <Card className="border-border bg-white">
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <select
            value={action}
            onChange={(e) => {
              const v = e.target.value;
              setAction(v);
              void loadLogs({ action: v, page: 1 });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="">All Actions</option>
            {filters.actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            value={entityType}
            onChange={(e) => {
              const v = e.target.value;
              setEntityType(v);
              void loadLogs({ entityType: v, page: 1 });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="">All Entities</option>
            {filters.entityTypes.map((et) => (
              <option key={et} value={et}>
                {et}
              </option>
            ))}
          </select>

          <select
            value={actorUserId}
            onChange={(e) => {
              const v = e.target.value;
              setActorUserId(v);
              void loadLogs({ actorUserId: v, page: 1 });
            }}
            className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-navy"
          >
            <option value="">All Users</option>
            {filters.actors.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.role})
              </option>
            ))}
          </select>

          <Input
            type="date"
            value={fromDate}
            onChange={(e) => {
              const v = e.target.value;
              setFromDate(v);
              void loadLogs({ from: v, page: 1 });
            }}
            aria-label="Audit From Date"
            className="h-9 text-xs"
          />

          <Input
            type="date"
            value={toDate}
            onChange={(e) => {
              const v = e.target.value;
              setToDate(v);
              void loadLogs({ to: v, page: 1 });
            }}
            aria-label="Audit To Date"
            className="h-9 text-xs"
          />

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadLogs({ search, page: 1 });
            }}
            className="relative flex items-center gap-1"
          >
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Reason / ID..."
              className="h-9 pl-8 text-xs"
            />
          </form>
        </CardContent>
      </Card>

      {/* Audit Table */}
      <Card className="border-border bg-white">
        <CardContent className="p-0">
          {items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={ShieldCheck}
                title="No audit entries found"
                description="Sensitive actions such as price edits, bill voids, stock adjustments, and staff changes appear here."
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F4F7FA]">
                  <TableHead className="w-8" />
                  <TableHead>Timestamp</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Entity</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => {
                  const isOpen = expandedId === row.id;
                  return (
                    <React.Fragment key={row.id}>
                      <TableRow
                        className="cursor-pointer hover:bg-[#F4F7FA]/70"
                        onClick={() => setExpandedId(isOpen ? null : row.id)}
                      >
                        <TableCell className="text-muted-foreground">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(row.createdAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs font-semibold text-navy">
                            {row.action}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">
                          <span className="font-medium text-navy">{row.entityType}</span>{" "}
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {row.entityId.slice(0, 8)}...
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-navy">
                          {row.actor.fullName} ({row.actor.role})
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                          {row.reason || "—"}
                        </TableCell>
                      </TableRow>

                      {isOpen ? (
                        <TableRow className="bg-[#F4F7FA]/60">
                          <TableCell colSpan={6} className="p-4">
                            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-navy">
                              <span>{t.audit.diffHeading}</span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                Entity ID: {row.entityId} {row.ipAddress ? `• IP: ${row.ipAddress}` : ""}
                              </span>
                            </div>
                            <div className="grid gap-3 md:grid-cols-2">
                              <div className="rounded-lg border border-border bg-white p-3">
                                <p className="mb-1 text-[11px] font-semibold uppercase text-rose-700">
                                  Before
                                </p>
                                <pre className="overflow-x-auto text-[11px] text-navy">
                                  {row.beforeJson ? JSON.stringify(row.beforeJson, null, 2) : "null"}
                                </pre>
                              </div>
                              <div className="rounded-lg border border-border bg-white p-3">
                                <p className="mb-1 text-[11px] font-semibold uppercase text-emerald-700">
                                  After
                                </p>
                                <pre className="overflow-x-auto text-[11px] text-navy">
                                  {row.afterJson ? JSON.stringify(row.afterJson, null, 2) : "null"}
                                </pre>
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span>
              Page {meta.page} of {meta.totalPages} ({meta.total} audit entries)
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={loading || meta.page <= 1}
                onClick={() => void loadLogs({ page: meta.page - 1 })}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || meta.page >= meta.totalPages}
                onClick={() => void loadLogs({ page: meta.page + 1 })}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
