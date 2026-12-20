import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().trim().min(2, "Category name must be at least 2 characters").max(100),
  parentId: z.string().uuid().nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
});

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    parentId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (d) => d.name !== undefined || d.parentId !== undefined || d.isActive !== undefined,
    { message: "At least one category field must be provided" },
  );

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
