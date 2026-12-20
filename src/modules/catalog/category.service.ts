import { Prisma } from "@prisma/client";
import type { CreateCategoryInput, UpdateCategoryInput } from "@/modules/catalog/category.schema";
import { prisma } from "@/shared/db/prisma";
import { conflictError, notFoundError, validationError } from "@/shared/errors/domain-error";

export interface CategoryDto {
  id: string;
  parentId: string | null;
  parentName: string | null;
  name: string;
  slug: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
}

function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.length > 0 ? base.slice(0, 110) : `cat-${Date.now()}`;
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function listCategories(
  storeId: string,
  includeInactive = false,
): Promise<CategoryDto[]> {
  const rows = await prisma.category.findMany({
    where: {
      storeId,
      ...(includeInactive ? {} : { isActive: true }),
    },
    include: {
      parent: { select: { name: true } },
      _count: { select: { products: true } },
    },
    orderBy: [{ parentId: "asc" }, { name: "asc" }],
  });

  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    parentName: row.parent?.name ?? null,
    name: row.name,
    slug: row.slug,
    isActive: row.isActive,
    productCount: row._count.products,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function listStoreUnits(storeId: string) {
  return prisma.unitOfMeasure.findMany({
    where: { storeId },
    orderBy: [{ isDiscrete: "desc" }, { code: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      symbol: true,
      isDiscrete: true,
      measurementType: true,
    },
  });
}

export async function createCategory(
  storeId: string,
  input: CreateCategoryInput,
): Promise<CategoryDto> {
  if (input.parentId) {
    const parent = await prisma.category.findFirst({
      where: { id: input.parentId, storeId },
    });
    if (!parent) {
      throw notFoundError("Parent category not found in this store");
    }
  }

  try {
    const created = await prisma.category.create({
      data: {
        storeId,
        parentId: input.parentId ?? null,
        name: input.name,
        slug: makeSlug(input.name),
        isActive: input.isActive,
      },
      include: {
        parent: { select: { name: true } },
        _count: { select: { products: true } },
      },
    });

    return {
      id: created.id,
      parentId: created.parentId,
      parentName: created.parent?.name ?? null,
      name: created.name,
      slug: created.slug,
      isActive: created.isActive,
      productCount: created._count.products,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflictError("CONFLICT", `Category "${input.name}" already exists under this parent`);
    }
    throw err;
  }
}

export async function updateCategory(
  storeId: string,
  categoryId: string,
  input: UpdateCategoryInput,
): Promise<CategoryDto> {
  const existing = await prisma.category.findFirst({
    where: { id: categoryId, storeId },
  });
  if (!existing) {
    throw notFoundError("Category not found");
  }

  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === categoryId) {
      throw validationError("Category cannot be its own parent");
    }

    // Walk ancestors to prevent circular hierarchy (e.g. A -> B -> A).
    let cursorId: string | null = input.parentId;
    const visited = new Set<string>([categoryId]);
    while (cursorId) {
      if (visited.has(cursorId)) {
        throw validationError("Circular category parent relationship is not allowed");
      }
      visited.add(cursorId);
      const ancestor: { id: string; parentId: string | null } | null =
        await prisma.category.findFirst({
          where: { id: cursorId, storeId },
          select: { id: true, parentId: true },
        });
      if (!ancestor) {
        throw notFoundError("Parent category not found in this store");
      }
      cursorId = ancestor.parentId;
    }
  }

  try {
    const updated = await prisma.category.update({
      where: { id: categoryId },
      data: {
        ...(input.name !== undefined ? { name: input.name, slug: makeSlug(input.name) } : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      include: {
        parent: { select: { name: true } },
        _count: { select: { products: true } },
      },
    });

    return {
      id: updated.id,
      parentId: updated.parentId,
      parentName: updated.parent?.name ?? null,
      name: updated.name,
      slug: updated.slug,
      isActive: updated.isActive,
      productCount: updated._count.products,
      createdAt: updated.createdAt.toISOString(),
    };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflictError("CONFLICT", "A category with this name already exists under this parent");
    }
    throw err;
  }
}
