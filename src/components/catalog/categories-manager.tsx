"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, FolderTree, Plus } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import type { CategoryDto } from "@/modules/catalog/category.service";

interface CategoriesManagerProps {
  initialCategories: CategoryDto[];
  canWrite: boolean;
}

export function CategoriesManager({ initialCategories, canWrite }: CategoriesManagerProps) {
  const { t } = useLocale();
  const { toast } = useToast();

  const [categories, setCategories] = React.useState<CategoryDto[]>(initialCategories);
  const [name, setName] = React.useState("");
  const [parentId, setParentId] = React.useState<string>("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const rootParents = React.useMemo(
    () => categories.filter((c) => c.parentId === null && c.isActive),
    [categories],
  );

  async function refreshCategories() {
    const res = await fetch("/api/v1/categories?includeInactive=true");
    const json = (await res.json()) as { ok: boolean; data?: CategoryDto[] };
    if (res.ok && json.ok && json.data) {
      setCategories(json.data);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/v1/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          parentId: parentId || null,
          isActive: true,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setErrorMessage(json.error?.message ?? t.common.errorTitle);
        return;
      }

      setName("");
      setParentId("");
      await refreshCategories();
      toast({ title: "Category saved" });
    } catch {
      setErrorMessage(t.errors.INTERNAL_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(cat: CategoryDto) {
    if (!canWrite) return;
    setErrorMessage(null);
    const res = await fetch(`/api/v1/categories/${cat.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !cat.isActive }),
    });
    const json = (await res.json()) as { ok: boolean; error?: { message?: string } };
    if (!res.ok || !json.ok) {
      setErrorMessage(json.error?.message ?? t.common.errorTitle);
      return;
    }
    await refreshCategories();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1">
            <Link
              href="/products"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy hover:text-primary-hover"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.catalog.productsTitle}</span>
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">
            {t.catalog.categoriesTitle}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t.catalog.categoriesSubtitle}</p>
        </div>
      </div>

      {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}

      {canWrite ? (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-navy">Add Category or Subcategory</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-3">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g., Grains & Pulses"
                aria-label="Category Name"
              />
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                aria-label="Parent Category"
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">Top-Level Category</option>
                {rootParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    Subcategory of: {p.name}
                  </option>
                ))}
              </select>
              <Button type="submit" disabled={submitting}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? "Adding..." : "Add Category"}</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {categories.length === 0 ? (
        <EmptyState
          title={t.catalog.emptyCategoriesTitle}
          description={t.catalog.emptyCategoriesDesc}
          icon={FolderTree}
        />
      ) : (
        <Card className="border-border bg-card shadow-xs">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-navy">Name</TableHead>
                  <TableHead className="text-navy">Parent</TableHead>
                  <TableHead className="text-navy">Products</TableHead>
                  <TableHead className="text-navy">Status</TableHead>
                  {canWrite ? <TableHead className="text-right text-navy">Action</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {categories.map((cat) => (
                  <TableRow key={cat.id}>
                    <TableCell className="font-medium text-navy">{cat.name}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {cat.parentName ?? "—"}
                    </TableCell>
                    <TableCell>{cat.productCount}</TableCell>
                    <TableCell>
                      <Badge variant={cat.isActive ? "accent" : "outline"}>
                        {cat.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    {canWrite ? (
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleToggleActive(cat)}
                        >
                          {cat.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
