import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, makeSuperAdmin, resetDb } from "./helpers";
import { prisma } from "../src/lib/prisma";
import { removeStaleRows } from "../src/lib/cleanup";

beforeEach(async () => {
  await resetDb();
});

async function register(email: string) {
  const res = await request(app).post("/api/auth/register").send({ name: "User", email, password: "correcthorse123" });
  return { userId: res.body.user?.id as string, token: res.body.accessToken as string, status: res.status };
}

function as(token: string) {
  const bearer = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
  return {
    get: (url: string) => bearer(request(app).get(url)),
    post: (url: string) => bearer(request(app).post(url)),
    put: (url: string) => bearer(request(app).put(url)),
    patch: (url: string) => bearer(request(app).patch(url)),
    delete: (url: string) => bearer(request(app).delete(url)),
  };
}

const field = (over: object) => ({ type: "TEXT", label: "Q", required: false, order: 0, config: {}, ...over });

async function publishedForm(token: string, fields: object[]) {
  const created = await as(token).post("/api/forms").send({ title: "Form" });
  const { id, slug } = created.body.form;
  const saved = await as(token).put(`/api/forms/${id}/fields`).send({ fields });
  await as(token).patch(`/api/forms/${id}`).send({ status: "PUBLISHED" });
  return { id: id as string, slug: slug as string, fields: saved.body.fields, idMap: saved.body.idMap };
}

const submit = (slug: string, answers: object[]) =>
  request(app).post(`/api/public/forms/${slug}/responses`).send({ answers });

describe("saving fields", () => {
  it("keeps answers when a field is removed and then restored", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-1" })]);
    const original = form.fields[0];
    await submit(form.slug, [{ fieldId: original.id, value: "kept" }]);

    await as(token).put(`/api/forms/${form.id}/fields`).send({ fields: [] });
    expect((await as(token).get(`/api/forms/${form.id}`)).body.form.fields).toHaveLength(0);

    const restored = await as(token).put(`/api/forms/${form.id}/fields`).send({ fields: [original] });
    expect(restored.body.fields[0].id).toBe(original.id);
    const responses = await as(token).get(`/api/forms/${form.id}/responses`);
    expect(responses.body.responses[0].answers).toEqual([{ fieldId: original.id, value: "kept" }]);
  });

  it("rewrites references to temporary ids", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [
      field({ id: "tmp-a", type: "NUMBER", order: 0 }),
      field({
        id: "tmp-b",
        order: 1,
        label: "Hello {tmp-a}",
        config: { formula: "{tmp-a} * 2", conditions: [{ fieldId: "tmp-a", operator: "equals", value: "1" }] },
      }),
    ]);
    const [a, b] = form.fields;
    expect(form.idMap).toEqual({ "tmp-a": a.id, "tmp-b": b.id });
    expect(b.label).toBe(`Hello {${a.id}}`);
    expect(b.config.formula).toBe(`{${a.id}} * 2`);
    expect(b.config.conditions[0].fieldId).toBe(a.id);
  });

  it("re-links references in duplicated and imported forms", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [
      field({ id: "tmp-a", order: 0 }),
      field({ id: "tmp-b", order: 1, config: { conditions: [{ fieldId: "tmp-a", operator: "equals", value: "x" }] } }),
    ]);

    const copy = await as(token).post(`/api/forms/${form.id}/duplicate`);
    const exported = await as(token).get(`/api/forms/${form.id}/export`);
    const imported = await as(token).post("/api/forms/import").send(exported.body);

    for (const res of [copy, imported]) {
      expect(res.status).toBe(201);
      const detail = await as(token).get(`/api/forms/${res.body.form.id}`);
      const [a, b] = detail.body.form.fields;
      expect(a.id).not.toBe(form.fields[0].id);
      expect(b.config.conditions[0].fieldId).toBe(a.id);
    }
  });
});

describe("public submissions", () => {
  it("accepts a signature far longer than a text answer, and only a PNG", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-s", type: "SIGNATURE", required: true })]);
    const [{ id }] = form.fields;
    const png = `data:image/png;base64,${"A".repeat(40_000)}`;
    expect((await submit(form.slug, [{ fieldId: id, value: png }])).status).toBe(201);
    expect((await submit(form.slug, [{ fieldId: id, value: "not an image" }])).status).toBe(400);
  });

  it("recomputes calculations and rejects values the form does not allow", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [
      field({ id: "tmp-q", type: "NUMBER", order: 0 }),
      field({ id: "tmp-t", type: "CALCULATION", order: 1, config: { formula: "{tmp-q} * 100" } }),
      field({ id: "tmp-d", type: "DROPDOWN", order: 2, config: { options: [{ id: "1", label: "A", value: "a" }] } }),
    ]);
    const [qty, total, choice] = form.fields;

    expect((await submit(form.slug, [{ fieldId: choice.id, value: "zzz" }])).status).toBe(400);

    const ok = await submit(form.slug, [
      { fieldId: qty.id, value: "5" },
      { fieldId: total.id, value: "1" },
    ]);
    expect(ok.status).toBe(201);
    const stored = await prisma.answer.findFirst({ where: { fieldId: total.id } });
    expect(stored?.value).toBe("500");
  });

  it("treats an all-blank address as unanswered", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-x", type: "ADDRESS", required: true })]);
    const blank = JSON.stringify({ street: "", city: " " });
    expect((await submit(form.slug, [{ fieldId: form.fields[0].id, value: blank }])).status).toBe(400);
  });
});

describe("export and paging", () => {
  it("neutralizes spreadsheet formulas but leaves numbers alone", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-a", order: 0 }), field({ id: "tmp-b", order: 1 })]);
    const [a, b] = form.fields;
    await submit(form.slug, [
      { fieldId: a.id, value: '=HYPERLINK("http://x")' },
      { fieldId: b.id, value: "-12.5" },
    ]);
    const csv = (await as(token).get(`/api/forms/${form.id}/responses/export`)).text;
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain(",-12.5");
  });

  it("pages through more than one screen of responses", async () => {
    const { token } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-a" })]);
    await prisma.response.createMany({ data: Array.from({ length: 55 }, () => ({ formId: form.id })) });
    const second = await as(token).get(`/api/forms/${form.id}/responses?page=2`);
    expect(second.body.total).toBe(55);
    expect(second.body.responses).toHaveLength(5);
  });
});

describe("department editors", () => {
  it("can edit content but not approval, ownership or responses", async () => {
    const admin = await register("admin@example.com");
    await makeSuperAdmin(admin.userId);
    const editor = await register("editor@example.com");
    const dept = (await as(admin.token).post("/api/admin/departments").send({ name: "Ops" })).body.department.id;
    const role = (
      await as(admin.token)
        .post("/api/admin/roles")
        .send({ name: "Editor", canView: true, canCreate: false, canEdit: true, canDelete: false })
    ).body.role.id;
    await as(admin.token).post("/api/admin/memberships").send({ userId: editor.userId, departmentId: dept, roleId: role });
    const id = (await as(admin.token).post("/api/forms").send({ title: "F", departmentId: dept })).body.form.id;
    const response = await prisma.response.create({ data: { formId: id } });

    const edit = as(editor.token);
    expect((await edit.patch(`/api/forms/${id}`).send({ title: "Renamed" })).status).toBe(200);
    expect((await edit.patch(`/api/forms/${id}`).send({ departmentId: null })).status).toBe(403);
    expect((await edit.patch(`/api/forms/${id}`).send({ requiresApproval: true, approverRoleId: role })).status).toBe(403);
    expect((await edit.delete(`/api/forms/${id}/responses/${response.id}`)).status).toBe(403);
    expect((await edit.get("/api/forms")).body.forms[0]).toMatchObject({ canManage: false, canEdit: true, canDelete: false });
  });
});

describe("accounts and housekeeping", () => {
  it("lets only an admin add accounts, ignoring capitals in email addresses", async () => {
    const admin = await register("admin@example.com");
    const account = { name: "P", email: "Person@Example.com", password: "correcthorse123" };
    expect((await as(admin.token).post("/api/admin/users").send(account)).status).toBe(403);
    await makeSuperAdmin(admin.userId);
    expect((await as(admin.token).post("/api/admin/users").send(account)).status).toBe(201);
    const again = { ...account, email: "person@example.com" };
    expect((await as(admin.token).post("/api/admin/users").send(again)).status).toBe(409);
    const login = await request(app).post("/api/auth/login").send({ email: "PERSON@example.com", password: "correcthorse123" });
    expect(login.status).toBe(200);
  });

  it("answers 404 for deleting something that is already gone", async () => {
    const admin = await register("admin@example.com");
    await makeSuperAdmin(admin.userId);
    expect((await as(admin.token).delete("/api/admin/departments/nope")).status).toBe(404);
  });

  it("removes spent tokens and old drafts only", async () => {
    const { token, userId } = await register("a@example.com");
    const form = await publishedForm(token, [field({ id: "tmp-a" })]);
    const old = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
    await prisma.refreshToken.create({ data: { userId, tokenHash: "expired", expiresAt: old } });
    await prisma.draftResponse.create({ data: { formId: form.id, answers: {}, updatedAt: old } });
    await prisma.draftResponse.create({ data: { formId: form.id, answers: {} } });

    await removeStaleRows();
    expect(await prisma.refreshToken.count()).toBe(1);
    expect(await prisma.draftResponse.count()).toBe(1);
  });
});
