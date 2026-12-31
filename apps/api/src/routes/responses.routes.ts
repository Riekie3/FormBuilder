import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { displayAnswerValue, isLayoutField, type FieldDto, type FormStatsDto, type ResponseDto } from "@sfb/shared";
import { prisma } from "../lib/prisma";
import { logActivity } from "../lib/activity";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { archiveOldResponses } from "../lib/archive";
import { toCsv } from "../lib/csv";
import { toXlsx } from "../lib/xlsx";
import { liveFields, loadAccessibleForm, toFieldDto } from "../lib/formAccess";

// Mounted inside formsRouter, so every route here already requires a login.
export const responsesRouter = Router();

const PAGE_SIZE = 50;
const REPORT_SIZE = 500;
const RESPONSE_INCLUDE = { answers: true, decidedBy: { select: { name: true } } } as const;

const querySchema = z.object({
  search: z.string().trim().max(200).default(""),
  page: z.coerce.number().int().min(1).catch(1),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  archived: z.string().optional(),
  all: z.string().optional(),
  // JSON: [{ fieldId, value }]
  filters: z.string().max(4000).optional(),
});
const filtersSchema = z.array(z.object({ fieldId: z.string(), value: z.string().max(200) })).max(10);

function parseFilters(raw: string | undefined) {
  if (!raw) return [];
  try {
    return filtersSchema.parse(JSON.parse(raw)).filter((f) => f.value !== "");
  } catch {
    throw new HttpError(400, "Invalid filters");
  }
}

// Choice fields match the chosen option exactly (Checkbox answers are
// comma-joined); everything else matches part of the text.
function answerMatches(field: FieldDto | undefined, value: string): Prisma.AnswerWhereInput {
  if (field?.type === "DROPDOWN" || field?.type === "RADIO") return { fieldId: field.id, value };
  if (field?.type === "CHECKBOX") {
    return {
      fieldId: field.id,
      OR: [{ value }, { value: { startsWith: `${value},` } }, { value: { endsWith: `,${value}` } }, { value: { contains: `,${value},` } }],
    };
  }
  return { fieldId: field?.id ?? "", value: { contains: value, mode: "insensitive" } };
}

function buildWhere(formId: string, fields: FieldDto[], query: z.infer<typeof querySchema>): Prisma.ResponseWhereInput {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const conditions: Prisma.ResponseWhereInput[] = parseFilters(query.filters).map((f) => ({
    answers: { some: answerMatches(byId.get(f.fieldId), f.value) },
  }));
  if (query.search) conditions.push({ answers: { some: { value: { contains: query.search, mode: "insensitive" } } } });
  return {
    formId,
    archivedAt: query.archived ? { not: null } : null,
    submittedAt: { gte: query.from, lte: query.to },
    AND: conditions,
  };
}

type ResponseRow = Prisma.ResponseGetPayload<{ include: typeof RESPONSE_INCLUDE }>;

function toResponseDto(r: ResponseRow): ResponseDto {
  return {
    id: r.id,
    submittedAt: r.submittedAt.toISOString(),
    answers: r.answers.map((a) => ({ fieldId: a.fieldId, value: a.value })),
    status: r.status,
    decidedByName: r.decidedBy?.name ?? null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionComment: r.decisionComment,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  };
}

async function answerFields(formId: string) {
  return (await liveFields(formId)).map(toFieldDto).filter((f) => !isLayoutField(f.type));
}

responsesRouter.get(
  "/:id/responses",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const query = querySchema.parse(req.query);
    await archiveOldResponses(form.id);
    const where = buildWhere(form.id, await answerFields(form.id), query);
    const pageSize = query.all ? REPORT_SIZE : PAGE_SIZE;

    const [total, responses] = await Promise.all([
      prisma.response.count({ where }),
      prisma.response.findMany({
        where,
        orderBy: { submittedAt: "desc" },
        include: RESPONSE_INCLUDE,
        skip: query.all ? 0 : (query.page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    res.json({ responses: responses.map(toResponseDto), total, page: query.page, pageSize });
  }),
);

// Same filters as the list, so what you see is what you export.
responsesRouter.get(
  "/:id/responses/export",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const query = querySchema.parse(req.query);
    const fields = await answerFields(form.id);
    const responses = await prisma.response.findMany({
      where: buildWhere(form.id, fields, query),
      orderBy: { submittedAt: "asc" },
      include: { answers: true },
    });

    const excel = req.query.format === "xlsx";
    const headers = ["Submitted At", ...(form.requiresApproval ? ["Status"] : []), ...fields.map((f) => f.label)];
    const rows = responses.map((r) => {
      const byField = new Map(r.answers.map((a) => [a.fieldId, a.value]));
      return [
        r.submittedAt.toISOString(),
        ...(form.requiresApproval ? [r.status ?? ""] : []),
        ...fields.map((f) => {
          const raw = byField.get(f.id);
          // Real numbers in Excel, so columns can be summed.
          const numeric = f.type === "NUMBER" || f.type === "CALCULATION" || f.type === "RATING";
          if (excel && numeric && raw && Number.isFinite(Number(raw))) return Number(raw);
          return displayAnswerValue(f, raw);
        }),
      ];
    });

    const extension = excel ? "xlsx" : "csv";
    res.setHeader(
      "Content-Type",
      excel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${form.slug}-responses.${extension}"`);
    await logActivity(req.userId!, "Exported responses", `${form.title} (${rows.length}, ${extension})`);
    res.send(excel ? toXlsx(headers, rows) : toCsv(headers, rows as string[][]));
  }),
);

async function loadResponse(formId: string, responseId: string) {
  const response = await prisma.response.findUnique({ where: { id: responseId }, include: RESPONSE_INCLUDE });
  if (!response || response.formId !== formId) throw new HttpError(404, "Response not found");
  return response;
}

responsesRouter.get(
  "/:id/responses/:responseId",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    res.json({ response: toResponseDto(await loadResponse(form.id, req.params.responseId)) });
  }),
);

responsesRouter.post(
  "/:id/responses/:responseId/restore",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "edit");
    await loadResponse(form.id, req.params.responseId);
    await prisma.response.update({ where: { id: req.params.responseId }, data: { archivedAt: null, keepActive: true } });
    await logActivity(req.userId!, "Restored a response", form.title);
    res.status(204).send();
  }),
);

// GET /api/forms/:id/stats?tzOffset=  (minutes, as Date#getTimezoneOffset)
responsesRouter.get(
  "/:id/stats",
  asyncHandler(async (req, res) => {
    const form = await loadAccessibleForm(req.params.id, req.userId!, "view");
    const tzOffset = z.coerce.number().int().min(-840).max(840).catch(0).parse(req.query.tzOffset);
    // Shifting by the offset lets the UTC getters read the viewer's local date.
    const local = (date: Date) => new Date(date.getTime() - tzOffset * 60_000);
    const today = local(new Date());

    const days = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 29 + i)).toISOString().slice(0, 10),
    );
    const months = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7),
    );

    const firstView = await prisma.formView.findFirst({ where: { formId: form.id }, orderBy: { createdAt: "asc" } });
    const [total, archived, views, sinceTracking, duration, recent] = await Promise.all([
      prisma.response.count({ where: { formId: form.id } }),
      prisma.response.count({ where: { formId: form.id, archivedAt: { not: null } } }),
      prisma.formView.count({ where: { formId: form.id } }),
      firstView ? prisma.response.count({ where: { formId: form.id, submittedAt: { gte: firstView.createdAt } } }) : 0,
      prisma.response.aggregate({ where: { formId: form.id }, _avg: { durationSeconds: true } }),
      prisma.response.findMany({
        where: { formId: form.id, submittedAt: { gte: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000) } },
        select: { submittedAt: true },
      }),
    ]);

    const stamps = recent.map((r) => local(r.submittedAt).toISOString());
    const count = (key: string) => stamps.filter((s) => s.startsWith(key)).length;
    const stats: FormStatsDto = {
      total,
      archived,
      views,
      // Capped: someone can submit twice from one visit.
      conversionRate: views > 0 ? Math.min(1, sinceTracking / views) : null,
      averageSeconds: duration._avg.durationSeconds === null ? null : Math.round(duration._avg.durationSeconds),
      daily: days.map((key) => ({ key, count: count(key) })),
      monthly: months.map((key) => ({ key, count: count(key) })),
    };
    res.json({ stats });
  }),
);
