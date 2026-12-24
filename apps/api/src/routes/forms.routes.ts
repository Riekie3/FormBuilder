import { randomUUID } from "crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { slugify } from "../lib/slug";
import { toCsv } from "../lib/csv";
import {
  canCreateInDepartment,
  canDecideOnForm,
  isSuperAdmin,
  resolveFormPermissions,
  viewableDepartmentIds,
} from "../lib/permissions";
import { FIELD_TYPES, isLayoutField, remapFieldRefs } from "@sfb/shared";
import type { FieldDto, FormDetailDto, FormSummaryDto, LookupDataset, ResponseDto } from "@sfb/shared";
import type { Field as PrismaField, Form as PrismaForm, Prisma } from "@prisma/client";

export const formsRouter = Router();
formsRouter.use(requireAuth);

type FormWithRelations = PrismaForm & {
  department: { name: string } | null;
  approverRole: { name: string } | null;
};

const FORM_INCLUDE = {
  department: { select: { name: true } },
  approverRole: { select: { name: true } },
} as const;

/**
 * Loads a form and enforces the requested action against the caller's
 * resolved permissions. `view` failures 404 (hide existence from users with
 * no access at all); `edit`/`delete` failures on a form the caller *can* see
 * are a 403, since they already know it exists.
 */
async function loadAccessibleForm(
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
function liveFields(formId: string) {
  return prisma.field.findMany({ where: { formId, deletedAt: null }, orderBy: { order: "asc" } });
}

/**
 * Builds rows for brand-new fields: assigns fresh ids and rewrites every
 * reference between them (conditions, formulas, piping) to match.
 */
function cloneFields(fields: { ref?: string; type: PrismaField["type"]; label: string; required: boolean; order: number; config: object }[]) {
  const ids = fields.map(() => randomUUID());
  const idMap = new Map<string, string>();
  fields.forEach((f, i) => f.ref && idMap.set(f.ref, ids[i]));
  return fields.map((f, i) => {
    const { label, config } = remapFieldRefs({ label: f.label, config: f.config as FieldDto["config"] }, idMap);
    return { id: ids[i], type: f.type, label, required: f.required, order: f.order, config: config as Prisma.InputJsonValue };
  });
}

function toFieldDto(field: PrismaField): FieldDto {
  return {
    id: field.id,
    type: field.type,
    label: field.label,
    required: field.required,
    order: field.order,
    config: (field.config as FieldDto["config"]) ?? {},
  };
}

async function toSummaryDto(
  form: FormWithRelations,
  responseCount: number,
  perms: { canEdit: boolean; canDelete: boolean },
  userId: string,
  // The list endpoint computes these in bulk instead of once per form.
  known?: { canApprove: boolean; pendingCount: number; canManage: boolean },
): Promise<FormSummaryDto> {
  const canApprove = known ? known.canApprove : form.requiresApproval ? await canDecideOnForm(userId, form) : false;
  const pendingCount = known
    ? known.pendingCount
    : form.requiresApproval
      ? await prisma.response.count({ where: { formId: form.id, status: "PENDING" } })
      : 0;
  const canManage = known ? known.canManage : form.ownerId === userId || (await isSuperAdmin(userId));

  return {
    id: form.id,
    title: form.title,
    slug: form.slug,
    status: form.status,
    responseCount,
    productCode: form.productCode,
    departmentId: form.departmentId,
    departmentName: form.department?.name ?? null,
    canEdit: perms.canEdit,
    canDelete: perms.canDelete,
    canManage,
    requiresApproval: form.requiresApproval,
    approverRoleId: form.approverRoleId,
    approverRoleName: form.approverRole?.name ?? null,
    canApprove,
    pendingCount,
    oneQuestionPerPage: form.oneQuestionPerPage,
    createdAt: form.createdAt.toISOString(),
    updatedAt: form.updatedAt.toISOString(),
  };
}

const createFormSchema = z.object({
  title: z.string().trim().min(1).max(200),
  departmentId: z.string().nullable().optional(),
});

// A named reference list a Lookup field autocompletes against — scoped to
// one form (the `id` just needs to be unique within it, not globally), so
// any number of Lookup fields in the same form can share one by pointing
// their config.lookupDatasetId at it.
const lookupDatasetSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1).max(100),
  values: z.array(z.string().trim().max(200)).max(2000),
});

const updateFormSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  departmentId: z.string().nullable().optional(),
  requiresApproval: z.boolean().optional(),
  approverRoleId: z.string().nullable().optional(),
  productCode: z.string().trim().max(120).nullable().optional(),
  oneQuestionPerPage: z.boolean().optional(),
  lookupDatasets: z.array(lookupDatasetSchema).max(20).optional(),
});

const fieldOptionSchema = z.object({
  id: z.string(),
  label: z.string().min(1).max(200),
  value: z.string().min(1).max(200),
});

const fieldConditionSchema = z.object({
  fieldId: z.string(),
  operator: z.enum(["equals", "not_equals", "contains"]),
  value: z.string().max(500),
});

const fieldConfigSchema = z.object({
  placeholder: z.string().max(200).optional(),
  helpText: z.string().max(500).optional(),
  options: z.array(fieldOptionSchema).max(50).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  maxRating: z.number().int().min(1).max(10).optional(),
  htmlContent: z.string().max(20000).optional(),
  richText: z.string().max(5000).optional(),
  defaultValue: z.string().max(500).optional(),
  formula: z.string().max(1000).optional(),
  precision: z.number().int().min(0).max(6).optional(),
  conditions: z.array(fieldConditionSchema).max(5).optional(),
  matrixRows: z.array(fieldOptionSchema).max(30).optional(),
  matrixColumns: z.array(fieldOptionSchema).max(10).optional(),
  prefillKey: z.string().trim().max(60).optional(),
  minLength: z.number().int().min(0).max(10000).optional(),
  maxLength: z.number().int().min(0).max(10000).optional(),
  format: z.enum(["any", "letters", "numbers", "alphanumeric"]).optional(),
  repeaterColumns: z.array(fieldOptionSchema).max(10).optional(),
  width: z.enum(["full", "half", "third"]).optional(),
  lookupDatasetId: z.string().optional(),
});

const fieldInputSchema = z.object({
  id: z.string().optional(),
  type: z.enum(FIELD_TYPES),
  // Not min(1): a PAGE_BREAK's label doubles as an optional next-page title,
  // so an empty label is a valid, deliberate choice for that type.
  label: z.string().trim().max(200),
  required: z.boolean(),
  order: z.number().int().min(0),
  config: fieldConfigSchema.default({}),
});

const fieldsPayloadSchema = z.object({
  fields: z.array(fieldInputSchema).max(200),
});

// Marks a file as ours so import can give a clear "not a valid export"
// error instead of a raw validation dump on arbitrary JSON, and leaves room
// for a future format migration if the shape ever needs to change.
const EXPORT_KIND = "smart-form-builder-export";
const EXPORT_VERSION = 1;

const importFormSchema = z.object({
  kind: z.literal(EXPORT_KIND),
  version: z.number().int(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  productCode: z.string().trim().max(120).nullable().optional(),
  oneQuestionPerPage: z.boolean().optional(),
  lookupDatasets: z.array(lookupDatasetSchema).max(20).optional(),
  // `ref` is the field's id at export time, used only to re-link references.
  fields: z.array(fieldInputSchema.extend({ ref: z.string().optional() })).max(200),
});

const decisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().trim().max(1000).optional(),
});

// GET /api/forms/my-departments — departments the caller can create forms
// in, for the "create under a department" picker (not an admin endpoint —
// every user needs to see their own memberships).
formsRouter.get(
  "/my-departments",
  asyncHandler(async (req, res) => {
    const memberships = await prisma.membership.findMany({
      where: { userId: req.userId! },
      include: { department: true, role: true },
    });
    const canCreateIn = memberships.filter((m) => m.role.canCreate);
    const unique = new Map(canCreateIn.map((m) => [m.departmentId, m.department.name]));
    res.json({ departments: [...unique.entries()].map(([id, name]) => ({ id, name })) });
  }),
);

// GET /api/forms/available-roles — every role, for the approver-role picker
// in form settings. Role names/permissions aren't sensitive; any
// authenticated user can see the list (only super admins can create/edit them).
formsRouter.get(
  "/available-roles",
  asyncHandler(async (_req, res) => {
    const roles = await prisma.role.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
    res.json({ roles });
  }),
);

// GET /api/forms/pending-approvals — every PENDING response across forms the
// caller can decide on (their own forms, or forms where they hold the
// designated approver role in that department; super admins see all).
formsRouter.get(
  "/pending-approvals",
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const admin = await isSuperAdmin(userId);

    const candidateForms = await prisma.form.findMany({
      where: { requiresApproval: true },
      include: FORM_INCLUDE,
    });

    const decidable = admin
      ? candidateForms
      : (
          await Promise.all(candidateForms.map(async (f) => ((await canDecideOnForm(userId, f)) ? f : null)))
        ).filter((f): f is FormWithRelations => f !== null);

    const results = await Promise.all(
      decidable.map(async (form) => {
        const [responses, fields] = await Promise.all([
          prisma.response.findMany({
            where: { formId: form.id, status: "PENDING" },
            orderBy: { submittedAt: "asc" },
            include: { answers: true },
          }),
          liveFields(form.id),
        ]);
        return responses.map((r) => ({
          responseId: r.id,
          formId: form.id,
          formTitle: form.title,
          submittedAt: r.submittedAt.toISOString(),
          answers: r.answers.map((a) => ({ fieldId: a.fieldId, value: a.value })),
          fields: fields.map(toFieldDto),
        }));
      }),
    );

    res.json({ pending: results.flat() });
  }),
);

// GET /api/forms — forms the caller owns, plus forms in departments they
// belong to (super admins see everything).
formsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const admin = await isSuperAdmin(userId);
    const departmentIds = admin ? [] : await viewableDepartmentIds(userId);

    const forms = await prisma.form.findMany({
      where: admin ? {} : { OR: [{ ownerId: userId }, { departmentId: { in: departmentIds } }] },
      orderBy: { updatedAt: "desc" },
      include: { _count: { select: { responses: true } }, ...FORM_INCLUDE },
    });

    const [memberships, pending] = await Promise.all([
      admin ? [] : prisma.membership.findMany({ where: { userId }, include: { role: true } }),
      prisma.response.groupBy({
        by: ["formId"],
        where: { status: "PENDING", formId: { in: forms.map((f) => f.id) } },
        _count: true,
      }),
    ]);
    const pendingByForm = new Map(pending.map((p) => [p.formId, p._count]));

    const dtos: FormSummaryDto[] = await Promise.all(
      forms.map((f) => {
        const owns = admin || f.ownerId === userId;
        const mine = memberships.filter((m) => m.departmentId === f.departmentId);
        const perms = {
          canEdit: owns || mine.some((m) => m.role.canEdit),
          canDelete: owns || mine.some((m) => m.role.canDelete),
        };
        return toSummaryDto(f, f._count.responses, perms, userId, {
          canManage: owns,
          canApprove: f.requiresApproval && (owns || mine.some((m) => m.roleId === f.approverRoleId)),
          pendingCount: f.requiresApproval ? (pendingByForm.get(f.id) ?? 0) : 0,
        });
      }),
    );
    res.json({ forms: dtos });
  }),
);

// POST /api/forms — create a new draft form, optionally under a department
formsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = createFormSchema.parse(req.body);
    const departmentId = body.departmentId ?? null;

    const allowed = await canCreateInDepartment(req.userId!, departmentId);
    if (!allowed) throw new HttpError(403, "You don't have permission to create forms in this department");

    const form = await prisma.form.create({
      data: {
        title: body.title,
        slug: slugify(body.title),
        ownerId: req.userId!,
        departmentId,
      },
      include: FORM_INCLUDE,
    });
    const dto = await toSummaryDto(form, 0, { canEdit: true, canDelete: true }, req.userId!);
    res.status(201).json({ form: dto });
  }),
);

// POST /api/forms/import — creates a new private Draft form from a
// previously-exported JSON file. Always private with no department and no
// approval config, regardless of what the export happened to contain — the
// file could have come from an entirely different account or instance, so
// there's no department/role/approver id here that's guaranteed to still
// mean the same thing (or exist at all).
formsRouter.post(
  "/import",
  asyncHandler(async (req, res) => {
    const parsed = importFormSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, "This doesn't look like a valid Smart Form Builder export file");
    }
    const body = parsed.data;

    const form = await prisma.form.create({
      data: {
        title: body.title,
        description: body.description ?? null,
        slug: slugify(body.title),
        ownerId: req.userId!,
        productCode: body.productCode ?? null,
        oneQuestionPerPage: body.oneQuestionPerPage ?? false,
        lookupDatasets: body.lookupDatasets ?? [],
        fields: { create: cloneFields(body.fields) },
      },
      include: FORM_INCLUDE,
    });

    const dto = await toSummaryDto(form, 0, { canEdit: true, canDelete: true }, req.userId!);
    res.status(201).json({ form: { ...dto, lookupDatasets: form.lookupDatasets as unknown as LookupDataset[] } });
  }),
);

// GET /api/forms/:id — full detail including fields, for the builder
formsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const perms = await resolveFormPermissions(req.userId!, form);
    const [fields, responseCount] = await Promise.all([
      liveFields(form.id),
      prisma.response.count({ where: { formId: form.id } }),
    ]);

    const summary = await toSummaryDto(form, responseCount, perms, req.userId!);
    const dto: FormDetailDto = {
      ...summary,
      description: form.description,
      fields: fields.map(toFieldDto),
      lookupDatasets: (form.lookupDatasets as LookupDataset[] | null) ?? [],
    };
    res.json({ form: dto });
  }),
);

// PATCH /api/forms/:id — update title/description/publish state/approval config
formsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "edit");
    const body = updateFormSchema.parse(req.body);

    if (body.departmentId !== undefined && body.departmentId !== form.departmentId) {
      const allowed = await canCreateInDepartment(req.userId!, body.departmentId);
      if (!allowed) throw new HttpError(403, "You don't have permission to move this form into that department");
    }

    // Editors can change a form's content, but not who controls it: only the
    // owner or a super admin may move it or change its approval rules.
    const changesControl =
      (body.departmentId !== undefined && body.departmentId !== form.departmentId) ||
      (body.requiresApproval !== undefined && body.requiresApproval !== form.requiresApproval) ||
      (body.approverRoleId !== undefined && body.approverRoleId !== form.approverRoleId);
    if (changesControl && form.ownerId !== req.userId && !(await isSuperAdmin(req.userId!))) {
      throw new HttpError(403, "Only the form's owner can change its department or approval settings");
    }

    const nextDepartmentId = body.departmentId !== undefined ? body.departmentId : form.departmentId;
    const nextRequiresApproval = body.requiresApproval ?? form.requiresApproval;
    const nextApproverRoleId = body.requiresApproval === false ? null : (body.approverRoleId ?? form.approverRoleId);

    if (nextRequiresApproval) {
      if (!nextDepartmentId) {
        throw new HttpError(400, "A form must belong to a department before it can require approval");
      }
      if (!nextApproverRoleId) {
        throw new HttpError(400, "Choose an approver role before enabling approval");
      }
      const role = await prisma.role.findUnique({ where: { id: nextApproverRoleId } });
      if (!role) throw new HttpError(400, "That role no longer exists");
    }

    const updated = await prisma.form.update({
      where: { id: form.id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
        ...(body.requiresApproval !== undefined ? { requiresApproval: body.requiresApproval } : {}),
        approverRoleId: nextRequiresApproval ? nextApproverRoleId : null,
        ...(body.productCode !== undefined ? { productCode: body.productCode || null } : {}),
        ...(body.oneQuestionPerPage !== undefined ? { oneQuestionPerPage: body.oneQuestionPerPage } : {}),
        ...(body.lookupDatasets !== undefined ? { lookupDatasets: body.lookupDatasets } : {}),
      },
      include: FORM_INCLUDE,
    });

    const [responseCount, perms] = await Promise.all([
      prisma.response.count({ where: { formId: form.id } }),
      resolveFormPermissions(req.userId!, updated),
    ]);
    const dto = await toSummaryDto(updated, responseCount, perms, req.userId!);
    // lookupDatasets isn't part of FormSummaryDto (kept off the dashboard's
    // list payload) but the builder's local state is a FormDetailDto that
    // needs the fresh value whenever this save actually touched it — the
    // client's merge (`{...prev, ...body.form}`) only overwrites keys that
    // are actually present, so omitting this when untouched leaves the
    // client's existing value alone.
    const responseBody =
      body.lookupDatasets !== undefined
        ? { ...dto, lookupDatasets: updated.lookupDatasets as unknown as LookupDataset[] }
        : dto;
    res.json({ form: responseBody });
  }),
);

// POST /api/forms/:id/duplicate — clones a form's settings and fields into a
// new DRAFT form owned by the caller. Cloning is a "copy for yourself"
// action that never modifies the source, so it only needs view access, not
// edit — a department member who can merely view a form can still use it as
// a starting point for their own draft.
formsRouter.post(
  "/:id/duplicate",
  asyncHandler(async (req, res) => {
    const source = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const sourceFields = await liveFields(source.id);

    // Department (and the approval config resolved against it) only carries
    // over if the caller can still create forms there themselves — otherwise
    // the clone would silently grant them department-wide visibility they
    // wouldn't otherwise have. Falls back to a private draft instead of
    // failing outright, since a private copy is still a useful starting point.
    const canKeepDepartment = await canCreateInDepartment(req.userId!, source.departmentId);
    const departmentId = canKeepDepartment ? source.departmentId : null;
    const requiresApproval = departmentId ? source.requiresApproval : false;
    const approverRoleId = departmentId ? source.approverRoleId : null;

    const duplicate = await prisma.form.create({
      data: {
        title: `${source.title} (copy)`,
        description: source.description,
        slug: slugify(source.title),
        // Always a draft, regardless of the source form's status — cloning
        // a published form shouldn't silently publish a second copy of it.
        status: "DRAFT",
        ownerId: req.userId!,
        departmentId,
        requiresApproval,
        approverRoleId,
        productCode: source.productCode,
        oneQuestionPerPage: source.oneQuestionPerPage,
        // Copied with the same dataset ids as the source — the cloned
        // fields' config.lookupDatasetId values are copied as-is too, so a
        // duplicated Lookup field keeps working against its dataset without
        // needing to be reattached.
        lookupDatasets: source.lookupDatasets as object,
        fields: { create: cloneFields(sourceFields.map((f) => ({ ...f, ref: f.id, config: f.config as object }))) },
      },
      include: FORM_INCLUDE,
    });

    const dto = await toSummaryDto(duplicate, 0, { canEdit: true, canDelete: true }, req.userId!);
    res.status(201).json({ form: { ...dto, lookupDatasets: duplicate.lookupDatasets as unknown as LookupDataset[] } });
  }),
);

// GET /api/forms/:id/export — a portable JSON snapshot of the form's
// structure, for backing up a form or sharing its design outside this
// account. Deliberately excludes anything instance-specific: id, slug,
// status, department/approval linkage (a role id from this account means
// nothing on a different one), and — obviously — responses. Only needs
// view access, same reasoning as duplicate: exporting never modifies the
// source.
formsRouter.get(
  "/:id/export",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const fields = await liveFields(form.id);

    const exportDto = {
      kind: EXPORT_KIND,
      version: EXPORT_VERSION,
      title: form.title,
      description: form.description,
      productCode: form.productCode,
      oneQuestionPerPage: form.oneQuestionPerPage,
      lookupDatasets: form.lookupDatasets,
      fields: fields.map((f) => ({
        ref: f.id,
        type: f.type,
        label: f.label,
        required: f.required,
        order: f.order,
        config: f.config,
      })),
    };

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${form.slug}.json"`);
    res.send(JSON.stringify(exportDto, null, 2));
  }),
);

// DELETE /api/forms/:id
formsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "delete");
    await prisma.form.delete({ where: { id: form.id } });
    res.status(204).send();
  }),
);

// PUT /api/forms/:id/fields — bulk save from the builder (autosave).
// Known ids are updated in place so Answers keep a stable foreign key; ids
// missing from the payload are soft-deleted (answers kept, and Undo restores
// the same row); unknown ids are temporary client ids, which get a real id
// here with every reference to them rewritten. `idMap` tells the client.
formsRouter.put(
  "/:id/fields",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "edit");
    const body = fieldsPayloadSchema.parse(req.body);

    const existing = await prisma.field.findMany({ where: { formId: form.id }, select: { id: true } });
    const existingIds = new Set(existing.map((f) => f.id));
    const incomingIds = new Set(body.fields.map((f) => f.id));
    const removed = [...existingIds].filter((id) => !incomingIds.has(id));

    const idMap = new Map<string, string>();
    for (const f of body.fields) {
      if (f.id && !existingIds.has(f.id)) idMap.set(f.id, randomUUID());
    }

    await prisma.$transaction([
      prisma.field.updateMany({ where: { id: { in: removed }, deletedAt: null }, data: { deletedAt: new Date() } }),
      ...body.fields.map((input) => {
        const f = remapFieldRefs(input, idMap);
        const data = {
          type: f.type,
          label: f.label,
          required: f.required,
          order: f.order,
          config: f.config,
          deletedAt: null,
        };
        return f.id && existingIds.has(f.id)
          ? prisma.field.update({ where: { id: f.id }, data })
          : prisma.field.create({ data: { ...data, id: f.id ? idMap.get(f.id) : undefined, formId: form.id } });
      }),
    ]);

    const fields = await liveFields(form.id);
    res.json({ fields: fields.map(toFieldDto), idMap: Object.fromEntries(idMap) });
  }),
);

const PAGE_SIZE = 50;

// GET /api/forms/:id/responses?search=&page=
formsRouter.get(
  "/:id/responses",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const where: Prisma.ResponseWhereInput = {
      formId: form.id,
      ...(search ? { answers: { some: { value: { contains: search, mode: "insensitive" } } } } : {}),
    };

    const [total, responses] = await Promise.all([
      prisma.response.count({ where }),
      prisma.response.findMany({
        where,
        orderBy: { submittedAt: "desc" },
        include: { answers: true, decidedBy: { select: { name: true } } },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);

    const dtos: ResponseDto[] = responses.map((r) => ({
      id: r.id,
      submittedAt: r.submittedAt.toISOString(),
      answers: r.answers.map((a) => ({ fieldId: a.fieldId, value: a.value })),
      status: r.status,
      decidedByName: r.decidedBy?.name ?? null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionComment: r.decisionComment,
    }));
    res.json({ responses: dtos, total, page, pageSize: PAGE_SIZE });
  }),
);

// GET /api/forms/:id/responses/export — CSV
formsRouter.get(
  "/:id/responses/export",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const fields = (await liveFields(form.id)).filter((f) => !isLayoutField(f.type));
    const responses = await prisma.response.findMany({
      where: { formId: form.id },
      orderBy: { submittedAt: "asc" },
      include: { answers: true },
    });

    const headers = ["Submitted At", ...(form.requiresApproval ? ["Status"] : []), ...fields.map((f) => f.label)];
    const rows = responses.map((r) => {
      const byField = new Map(r.answers.map((a) => [a.fieldId, a.value]));
      return [
        r.submittedAt.toISOString(),
        ...(form.requiresApproval ? [r.status ?? ""] : []),
        ...fields.map((f) => byField.get(f.id) ?? ""),
      ];
    });

    const csv = toCsv(headers, rows);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${form.slug}-responses.csv"`);
    res.send(csv);
  }),
);

// DELETE /api/forms/:id/responses/:responseId — destroys collected data, so it
// needs the delete permission, not just edit.
formsRouter.delete(
  "/:id/responses/:responseId",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "delete");
    const response = await prisma.response.findUnique({ where: { id: req.params.responseId } });
    if (!response || response.formId !== form.id) {
      throw new HttpError(404, "Response not found");
    }
    await prisma.response.delete({ where: { id: response.id } });
    res.status(204).send();
  }),
);

// PATCH /api/forms/:id/responses/:responseId/decision — Approve/Reject a
// pending response. Gated on canDecideOnForm, not the general edit permission.
formsRouter.patch(
  "/:id/responses/:responseId/decision",
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { id: req.params.id }, include: FORM_INCLUDE });
    if (!form) throw new HttpError(404, "Form not found");

    const perms = await resolveFormPermissions(req.userId!, form);
    if (!perms.canView) throw new HttpError(404, "Form not found");
    if (!form.requiresApproval) throw new HttpError(400, "This form doesn't use an approval workflow");

    const allowed = await canDecideOnForm(req.userId!, form);
    if (!allowed) throw new HttpError(403, "You don't have permission to decide on this form's submissions");

    const response = await prisma.response.findUnique({ where: { id: req.params.responseId } });
    if (!response || response.formId !== form.id) throw new HttpError(404, "Response not found");
    if (response.status !== "PENDING") throw new HttpError(409, "This response has already been decided");

    const body = decisionSchema.parse(req.body);
    // Conditional on still being PENDING, so two approvers can't both decide.
    const { count } = await prisma.response.updateMany({
      where: { id: response.id, status: "PENDING" },
      data: {
        status: body.decision,
        decidedByUserId: req.userId!,
        decidedAt: new Date(),
        decisionComment: body.comment ?? null,
      },
    });
    if (count === 0) throw new HttpError(409, "This response has already been decided");
    const updated = await prisma.response.findUniqueOrThrow({
      where: { id: response.id },
      include: { answers: true, decidedBy: { select: { name: true } } },
    });

    const dto: ResponseDto = {
      id: updated.id,
      submittedAt: updated.submittedAt.toISOString(),
      answers: updated.answers.map((a) => ({ fieldId: a.fieldId, value: a.value })),
      status: updated.status,
      decidedByName: updated.decidedBy?.name ?? null,
      decidedAt: updated.decidedAt?.toISOString() ?? null,
      decisionComment: updated.decisionComment,
    };
    res.json({ response: dto });
  }),
);
