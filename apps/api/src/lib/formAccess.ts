import type { Field as PrismaField, Form as PrismaForm } from "@prisma/client";
import type { FieldDto } from "@sfb/shared";
import { prisma } from "./prisma";
import { HttpError } from "../middleware/errorHandler";
import { resolveFormPermissions } from "./permissions";

export type FormWithRelations = PrismaForm & {
  department: { name: string } | null;
  approverRole: { name: string } | null;
};

export const FORM_INCLUDE = {
  department: { select: { name: true } },
  approverRole: { select: { name: true } },
} as const;

/**
 * Loads a form and enforces the requested action against the caller's
 * resolved permissions. `view` failures 404 (hide existence from users with
 * no access at all); `edit`/`delete` failures on a form the caller *can* see
 * are a 403, since they already know it exists.
 */
export async function loadAccessibleForm(
  formId: string,
  userId: string,
  requiredAction: "view" | "edit" | "delete",
): Promise<FormWithRelations> {
  const form = await prisma.form.findUnique({ where: { id: formId }, include: FORM_INCLUDE });
  if (!form) throw new HttpError(404, "Form not found");

  const perms = await resolveFormPermissions(userId, form);
  if (!perms.canView) throw new HttpError(404, "Form not found");
  if (requiredAction === "edit" && !perms.canEdit) throw new HttpError(403, "You don't have permission to edit this form");
  if (requiredAction === "delete" && !perms.canDelete) throw new HttpError(403, "You don't have permission to delete this form");

  return form;
}

/** The fields currently on a form (removed ones are kept only for their answers). */
export function liveFields(formId: string) {
  return prisma.field.findMany({ where: { formId, deletedAt: null }, orderBy: { order: "asc" } });
}

export function toFieldDto(field: PrismaField): FieldDto {
  return {
    id: field.id,
    type: field.type,
    label: field.label,
    required: field.required,
    order: field.order,
    config: (field.config as FieldDto["config"]) ?? {},
  };
}
