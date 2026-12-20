"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  History,
  KeyRound,
  Plus,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from "lucide-react";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import type { StaffDirectoryRow } from "@/modules/staff/staff.service";

export interface StaffActivityData {
  period: { fromDate: string; toDate: string };
  staffMetrics: Array<{
    userId: string;
    fullName: string;
    username: string;
    role: string;
    isActive: boolean;
    lastLoginAt: string | null;
    salesCount: number;
    salesTotal: string;
    voidCount: number;
    returnsCount: number;
    returnsTotal: string;
    expensesCount: number;
    expensesTotal: string;
  }>;
  loginHistory: Array<{
    id: string;
    usernameAttempted: string;
    userFullName: string | null;
    userRole: string | null;
    success: boolean;
    failureReason: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string;
  }>;
}

const ROLE_BADGE: Record<StaffDirectoryRow["role"], string> = {
  OWNER: "border-teal-200 bg-teal-50 text-[#0d9488]",
  MANAGER: "border-blue-200 bg-blue-50 text-blue-700",
  CASHIER: "border-slate-300 bg-slate-50 text-slate-700",
  INVENTORY_MANAGER: "border-amber-200 bg-amber-50 text-amber-800",
};

function AddStaffForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [fullName, setFullName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<"MANAGER" | "CASHIER" | "INVENTORY_MANAGER" | "OWNER">(
    "CASHIER",
  );
  const [phone, setPhone] = React.useState("");
  const [maxDiscountPct, setMaxDiscountPct] = React.useState("5");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          username: username.trim().toLowerCase(),
          password,
          role,
          phone: phone.trim() || null,
          maxDiscountPct: Number(maxDiscountPct || 0),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to create staff account");
        setSubmitting(false);
        return;
      }
      toast({
        title: "Staff account created",
        description: `${json.data.fullName} (@${json.data.username}) — ${json.data.role}`,
      });
      onCreated();
    } catch {
      setErrorMsg("Network error while adding staff");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Full Name *</label>
          <Input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g., Kiran Pawar"
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Username *</label>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            placeholder="kiran.cashier"
            required
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Role *</label>
          <select
            value={role}
            onChange={(e) =>
              setRole(e.target.value as "MANAGER" | "CASHIER" | "INVENTORY_MANAGER" | "OWNER")
            }
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            <option value="CASHIER">Cashier (POS &amp; Udhaar)</option>
            <option value="INVENTORY_MANAGER">Inventory Manager</option>
            <option value="MANAGER">Manager (Operations &amp; P&amp;L)</option>
            <option value="OWNER">Owner (Full Admin)</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Max POS Discount %</label>
          <Input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={maxDiscountPct}
            onChange={(e) => setMaxDiscountPct(e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Initial Password (min 8 chars) *</label>
          <Input
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Phone</label>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Optional mobile"
          />
        </div>
      </div>

      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Creating..." : "Create Staff"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function EditStaffForm({
  staff,
  currentUserId,
  onCancel,
  onUpdated,
}: {
  staff: StaffDirectoryRow;
  currentUserId: string;
  onCancel: () => void;
  onUpdated: () => void;
}) {
  const { toast } = useToast();
  const [fullName, setFullName] = React.useState(staff.fullName);
  const [role, setRole] = React.useState(staff.role);
  const [maxDiscountPct, setMaxDiscountPct] = React.useState(staff.maxDiscountPct);
  const [isActive, setIsActive] = React.useState(staff.isActive);
  const [newPassword, setNewPassword] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const isSelf = staff.id === currentUserId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/staff/${staff.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          role,
          maxDiscountPct: Number(maxDiscountPct || 0),
          isActive,
          ...(newPassword.trim().length > 0 ? { newPassword } : {}),
          reason: reason.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to update staff account");
        setSubmitting(false);
        return;
      }
      toast({
        title: "Staff account updated",
        description:
          isActive === false
            ? `${json.data.fullName} disabled and all active sessions revoked.`
            : `${json.data.fullName} updated successfully.`,
      });
      onUpdated();
    } catch {
      setErrorMsg("Network error while updating staff");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Full Name *</label>
          <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as StaffDirectoryRow["role"])}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy"
          >
            <option value="CASHIER">Cashier</option>
            <option value="INVENTORY_MANAGER">Inventory Manager</option>
            <option value="MANAGER">Manager</option>
            <option value="OWNER">Owner</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Max POS Discount %</label>
          <Input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={maxDiscountPct}
            onChange={(e) => setMaxDiscountPct(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-navy">Account Status</label>
          <select
            value={isActive ? "active" : "disabled"}
            disabled={isSelf}
            onChange={(e) => setIsActive(e.target.value === "active")}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-navy disabled:opacity-60"
          >
            <option value="active">Active (Can Sign In)</option>
            <option value="disabled">Disabled (Revokes Sessions Immediately)</option>
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="flex items-center gap-1.5 text-xs font-medium text-navy">
          <KeyRound className="h-3.5 w-3.5 text-[#16B8A6]" />
          Reset Password (optional, min 8 chars — forces re-login)
        </label>
        <Input
          type="password"
          minLength={8}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="Leave blank to keep existing password"
        />
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-navy">Audit Reason</label>
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g., Shift promotion or staff left shop"
        />
      </div>

      {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting} className="bg-[#16B8A6] text-white hover:bg-[#13a090]">
          {submitting ? "Saving..." : "Save Changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function StaffConsole({
  initialStaff,
  initialActivity,
  currentUserId,
}: {
  initialStaff: StaffDirectoryRow[];
  initialActivity: StaffActivityData;
  currentUserId: string;
}) {
  const { t } = useLocale();
  const [staff, setStaff] = React.useState<StaffDirectoryRow[]>(initialStaff);
  const [activity, setActivity] = React.useState<StaffActivityData>(initialActivity);
  const [tab, setTab] = React.useState<"directory" | "activity" | "logins">("directory");
  const [addOpen, setAddOpen] = React.useState(false);
  const [editTarget, setEditTarget] = React.useState<StaffDirectoryRow | null>(null);

  const reloadAll = React.useCallback(async () => {
    const [sRes, aRes] = await Promise.all([
      fetch("/api/v1/staff"),
      fetch("/api/v1/staff/activity"),
    ]);
    const [sJson, aJson] = await Promise.all([sRes.json(), aRes.json()]);
    if (sRes.ok && sJson.ok) setStaff(sJson.data.items);
    if (aRes.ok && aJson.ok) setActivity(aJson.data);
  }, []);

  return (
    <div className="space-y-5">
      {/* Sub-navigation: Staff & Activity <-> Audit Log Explorer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
        <div className="flex items-center gap-2">
          <Link
            href="/staff"
            className="inline-flex items-center gap-2 rounded-lg bg-[#16B8A6] px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs"
          >
            <Users className="h-4 w-4" />
            {t.staff.title}
          </Link>
          <Link
            href="/audit"
            className="inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium text-navy hover:bg-[#F4F7FA]"
          >
            <ShieldCheck className="h-4 w-4 text-[#16B8A6]" />
            {t.audit.tabLink}
          </Link>
        </div>
        <Button
          size="sm"
          onClick={() => setAddOpen(true)}
          className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t.staff.addStaff}
        </Button>
      </div>

      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-navy">{t.staff.title}</h1>
        <p className="text-sm text-muted-foreground">{t.staff.subtitle}</p>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab("directory")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-semibold ${
            tab === "directory" ? "bg-[#172B4D] text-white" : "text-navy hover:bg-white"
          }`}
        >
          <UserPlus className="h-4 w-4" />
          {t.staff.tabStaff} ({staff.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("activity")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-semibold ${
            tab === "activity" ? "bg-[#172B4D] text-white" : "text-navy hover:bg-white"
          }`}
        >
          <Activity className="h-4 w-4" />
          {t.staff.tabActivity} ({activity.period.fromDate} – {activity.period.toDate})
        </button>
        <button
          type="button"
          onClick={() => setTab("logins")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-semibold ${
            tab === "logins" ? "bg-[#172B4D] text-white" : "text-navy hover:bg-white"
          }`}
        >
          <History className="h-4 w-4" />
          {t.staff.tabLogins} ({activity.loginHistory.length})
        </button>
      </div>

      {tab === "directory" ? (
        <Card className="border-border bg-white">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F4F7FA]">
                  <TableHead>Name &amp; Username</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Max Discount %</TableHead>
                  <TableHead className="text-right">Active Sessions</TableHead>
                  <TableHead>Last Login</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staff.map((row) => (
                  <TableRow key={row.id} className={!row.isActive ? "opacity-60" : ""}>
                    <TableCell>
                      <div className="font-semibold text-navy">{row.fullName}</div>
                      <div className="text-xs text-muted-foreground">
                        @{row.username}
                        {row.phone ? ` • ${row.phone}` : ""}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={ROLE_BADGE[row.role]}>
                        {row.role}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-navy">
                      {row.maxDiscountPct}%
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-navy">
                      {row.activeSessionsCount}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.lastLoginAt
                        ? new Date(row.lastLoginAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "Never"}
                    </TableCell>
                    <TableCell>
                      {row.isActive ? (
                        <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
                          <UserCheck className="mr-1 h-3 w-3" />
                          Active
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="bg-red-50 text-red-700 hover:bg-red-50">
                          <UserX className="mr-1 h-3 w-3" />
                          Disabled
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setEditTarget(row)}>
                        Manage
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {tab === "activity" ? (
        <Card className="border-border bg-white">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F4F7FA]">
                  <TableHead>Staff Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Sales Bills</TableHead>
                  <TableHead className="text-right">Sales Total (₹)</TableHead>
                  <TableHead className="text-right">Voided Bills</TableHead>
                  <TableHead className="text-right">Returns Processed</TableHead>
                  <TableHead className="text-right">Expenses Logged</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.staffMetrics.map((m) => (
                  <TableRow key={m.userId}>
                    <TableCell>
                      <div className="font-semibold text-navy">{m.fullName}</div>
                      <div className="text-xs text-muted-foreground">@{m.username}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs text-navy">
                        {m.role}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">{m.salesCount}</TableCell>
                    <TableCell className="text-right font-semibold text-navy">
                      <MoneyDisplay amount={m.salesTotal} />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-rose-700">
                      {m.voidCount}
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      {m.returnsCount} (<MoneyDisplay amount={m.returnsTotal} />)
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      {m.expensesCount} (<MoneyDisplay amount={m.expensesTotal} />)
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {tab === "logins" ? (
        <Card className="border-border bg-white">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#F4F7FA]">
                  <TableHead>Timestamp</TableHead>
                  <TableHead>Username Attempted</TableHead>
                  <TableHead>Staff Name / Role</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>IP Address</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.loginHistory.map((lh) => (
                  <TableRow key={lh.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(lh.createdAt).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-navy">
                      @{lh.usernameAttempted}
                    </TableCell>
                    <TableCell className="text-xs text-navy">
                      {lh.userFullName ? `${lh.userFullName} (${lh.userRole})` : "Unknown user"}
                    </TableCell>
                    <TableCell>
                      {lh.success ? (
                        <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
                          SUCCESS
                        </Badge>
                      ) : (
                        <Badge variant="destructive">
                          FAILED{lh.failureReason ? `: ${lh.failureReason}` : ""}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {lh.ipAddress || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {/* Add Staff Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-navy">{t.staff.addStaff}</DialogTitle>
            <DialogDescription>
              Assign store role permissions enforced strictly on backend routes.
            </DialogDescription>
          </DialogHeader>
          {addOpen ? (
            <AddStaffForm
              onCancel={() => setAddOpen(false)}
              onCreated={() => {
                setAddOpen(false);
                void reloadAll();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Edit Staff Dialog */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-navy">
              {t.staff.editStaff}: {editTarget?.fullName}
            </DialogTitle>
            <DialogDescription>
              All modifications are logged to the immutable Audit Trail. Disabling revokes all active
              sessions immediately.
            </DialogDescription>
          </DialogHeader>
          {editTarget ? (
            <EditStaffForm
              staff={editTarget}
              currentUserId={currentUserId}
              onCancel={() => setEditTarget(null)}
              onUpdated={() => {
                setEditTarget(null);
                void reloadAll();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
