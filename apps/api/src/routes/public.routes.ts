import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { publicSubmissionRateLimit, publicViewRateLimit } from "../middleware/rateLimit";
import { sha256Hex } from "../lib/hash";
import {
  computeVisibleFieldIds,
  evaluateFormula,
  getFieldValidationError,
  isComputedField,
  isFieldAnswerComplete,
  isLayoutField,
} from "@sfb/shared";
import type { FieldDto, LookupDataset, PublicFormDto } from "@sfb/shared";
import type { Field as PrismaField } from "@prisma/client";

export const publicRouter = Router();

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

// Signatures are PNG data URLs, far longer than typed answers; the per-type
// limit for everything else is enforced by getFieldValidationError.
const answersSchema = z.array(z.object({ fieldId: z.string(), value: z.string().max(200_000) })).max(200);

const submitSchema = z.object({
  answers: answersSchema,
  // Present when this submission finishes a previously-saved draft — lets
  // the server clean up the now-redundant DraftResponse in the same request.
  resumeToken: z.string().optional(),
  // How long the form was open; used for the average completion time.
  durationSeconds: z.number().int().min(0).optional(),
});

const draftSaveSchema = z.object({
  // Absent on the first save (a new draft is created and its token
  // returned); present on every save after that to update in place instead
  // of accumulating a new row per autosave/click.
  token: z.string().optional(),
  answers: answersSchema,
});

publicRouter.get(
  "/forms/:slug",
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { slug: req.params.slug } });
    if (!form || form.status !== "PUBLISHED") {
      throw new HttpError(404, "This form isn't available");
    }

    const fields = await prisma.field.findMany({ where: { formId: form.id, deletedAt: null }, orderBy: { order: "asc" } });
    const dto: PublicFormDto = {
      id: form.id,
      title: form.title,
      description: form.description,
      fields: fields.map(toFieldDto),
      requiresApproval: form.requiresApproval,
      oneQuestionPerPage: form.oneQuestionPerPage,
      lookupDatasets: (form.lookupDatasets as unknown as LookupDataset[] | null) ?? [],
    };
    res.json({ form: dto });
  }),
);

// Counted once per visitor session by the public page, for conversion rate.
publicRouter.post(
  "/forms/:slug/view",
  publicViewRateLimit,
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { slug: req.params.slug } });
    if (!form || form.status !== "PUBLISHED") {
      throw new HttpError(404, "This form isn't available");
    }
    await prisma.formView.create({ data: { formId: form.id } });
    res.status(204).send();
  }),
);

publicRouter.post(
  "/forms/:slug/responses",
  publicSubmissionRateLimit,
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { slug: req.params.slug } });
    if (!form || form.status !== "PUBLISHED") {
      throw new HttpError(404, "This form isn't available");
    }

    const body = submitSchema.parse(req.body);
    const fields = await prisma.field.findMany({ where: { formId: form.id, deletedAt: null }, orderBy: { order: "asc" } });
    const valueByFieldId = new Map(body.answers.map((a) => [a.fieldId, a.value]));
    const answersByFieldId = Object.fromEntries(valueByFieldId);
    // Never trust the browser for values the form itself determines.
    for (const field of fields) {
      const config = toFieldDto(field).config;
      if (field.type === "HIDDEN" && !config.prefillKey) {
        answersByFieldId[field.id] = config.defaultValue ?? "";
      }
      if (field.type === "CALCULATION") {
        const result = evaluateFormula(config.formula ?? "", answersByFieldId, config.precision ?? 2);
        answersByFieldId[field.id] = result === null ? "" : String(result);
      }
    }
    // A condition that hid this field — or hid the Section containing it —
    // from the visitor also excuses it from required-ness — the server must
    // agree with what the client actually showed, evaluated against the
    // same submitted answers.
    const visibleFieldIds = computeVisibleFieldIds(fields.map(toFieldDto), answersByFieldId);

    for (const field of fields) {
      if (isLayoutField(field.type) || isComputedField(field.type)) continue;
      if (!visibleFieldIds.has(field.id)) continue;
      const value = answersByFieldId[field.id];
      if (field.required && !isFieldAnswerComplete(toFieldDto(field), value)) {
        throw new HttpError(400, `"${field.label}" is required`);
      }
      // Format/length/range constraints apply whenever a value is present,
      // independent of required-ness — an optional Email field, if filled
      // in, still has to actually look like an email.
      const validationError = getFieldValidationError(toFieldDto(field), value ?? "");
      if (validationError) {
        throw new HttpError(400, `"${field.label}": ${validationError}`);
      }
    }

    // Only store answers to questions the visitor could actually see.
    const validAnswers = fields
      .filter((f) => visibleFieldIds.has(f.id) && !isLayoutField(f.type))
      .map((f) => ({ fieldId: f.id, value: answersByFieldId[f.id] ?? "" }))
      .filter((a) => a.value.trim() !== "");
    const ipHash = req.ip ? sha256Hex(req.ip) : undefined;

    await prisma.response.create({
      data: {
        formId: form.id,
        ipHash,
        // Ignore implausible values (a tab left open for more than a day).
        durationSeconds: body.durationSeconds && body.durationSeconds <= 86_400 ? body.durationSeconds : null,
        status: form.requiresApproval ? "PENDING" : null,
        answers: { create: validAnswers.map((a) => ({ fieldId: a.fieldId, value: a.value })) },
      },
    });

    if (body.resumeToken) {
      // Best-effort: a missing/mismatched token just means there was nothing
      // to clean up, not a failed submission.
      await prisma.draftResponse.deleteMany({ where: { token: body.resumeToken, formId: form.id } });
    }

    res.status(201).json({ ok: true });
  }),
);

publicRouter.post(
  "/forms/:slug/draft",
  publicSubmissionRateLimit,
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { slug: req.params.slug } });
    if (!form || form.status !== "PUBLISHED") {
      throw new HttpError(404, "This form isn't available");
    }

    const body = draftSaveSchema.parse(req.body);
    const answers = Object.fromEntries(body.answers.map((a) => [a.fieldId, a.value]));

    if (body.token) {
      const existing = await prisma.draftResponse.findUnique({ where: { token: body.token } });
      if (existing && existing.formId === form.id) {
        await prisma.draftResponse.update({ where: { token: body.token }, data: { answers } });
        res.json({ token: body.token });
        return;
      }
    }

    const draft = await prisma.draftResponse.create({ data: { formId: form.id, answers } });
    res.status(201).json({ token: draft.token });
  }),
);

publicRouter.get(
  "/forms/:slug/draft/:token",
  asyncHandler(async (req, res) => {
    const form = await prisma.form.findUnique({ where: { slug: req.params.slug } });
    if (!form || form.status !== "PUBLISHED") {
      throw new HttpError(404, "This form isn't available");
    }

    const draft = await prisma.draftResponse.findUnique({ where: { token: req.params.token } });
    if (!draft || draft.formId !== form.id) {
      throw new HttpError(404, "This saved draft isn't available");
    }

    res.json({ answers: draft.answers as Record<string, string> });
  }),
);
