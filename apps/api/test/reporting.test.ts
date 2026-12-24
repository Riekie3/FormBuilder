import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { unzipSync, strFromU8 } from "fflate";
import { app, resetDb } from "./helpers";
import { prisma } from "../src/lib/prisma";

beforeEach(async () => {
  await resetDb();
});

const DAY = 24 * 60 * 60 * 1000;

async function setup() {
  const res = await request(app)
    .post("/api/auth/register")
    .send({ name: "Owner", email: "o@example.com", password: "correcthorse123" });
  const auth = (r: request.Test) => r.set("Authorization", `Bearer ${res.body.accessToken}`);
  const form = (await auth(request(app).post("/api/forms")).send({ title: "Survey" })).body.form;
  const saved = await auth(request(app).put(`/api/forms/${form.id}/fields`)).send({
    fields: [
      { id: "tmp-n", type: "TEXT", label: "Name", required: false, order: 0, config: {} },
      {
        id: "tmp-c",
        type: "CHECKBOX",
        label: "Tags",
        required: false,
        order: 1,
        config: { options: [{ id: "1", label: "Red", value: "red" }, { id: "2", label: "Dark red", value: "dark-red" }] },
      },
      { id: "tmp-q", type: "NUMBER", label: "Qty", required: false, order: 2, config: {} },
    ],
  });
  await auth(request(app).patch(`/api/forms/${form.id}`)).send({ status: "PUBLISHED" });
  const [name, tags, qty] = saved.body.fields;

  const add = (who: string, tag: string, ageDays = 0, status: "PENDING" | null = null) =>
    prisma.response.create({
      data: {
        formId: form.id,
        status,
        submittedAt: new Date(Date.now() - ageDays * DAY),
        answers: {
          create: [
            { fieldId: name.id, value: who },
            { fieldId: tags.id, value: tag },
            { fieldId: qty.id, value: "7" },
          ],
        },
      },
    });
  const list = (query: Record<string, string> = {}) =>
    auth(request(app).get(`/api/forms/${form.id}/responses`)).query(query);
  return { auth, form, name, tags, add, list };
}

describe("filtering", () => {
  it("narrows by date range and by column, matching choices exactly", async () => {
    const { tags, name, add, list } = await setup();
    await add("Aisha", "red", 0);
    await add("Ben", "dark-red", 10);

    const recent = await list({ from: new Date(Date.now() - DAY).toISOString() });
    expect(recent.body.total).toBe(1);
    const older = await list({ to: new Date(Date.now() - DAY).toISOString() });
    expect(older.body.total).toBe(1);

    const red = await list({ filters: JSON.stringify([{ fieldId: tags.id, value: "red" }]) });
    expect(red.body.total).toBe(1);
    const both = await list({
      filters: JSON.stringify([
        { fieldId: tags.id, value: "red" },
        { fieldId: name.id, value: "ben" },
      ]),
    });
    expect(both.body.total).toBe(0);
    expect((await list({ filters: "nonsense" })).status).toBe(400);
  });
});

describe("export", () => {
  it("writes an .xlsx with labels, real numbers and the same filters", async () => {
    const { auth, form, tags, add } = await setup();
    await add("=1+1", "red");
    await add("Ben", "dark-red");

    const res = await auth(request(app).get(`/api/forms/${form.id}/responses/export`))
      .query({ format: "xlsx", filters: JSON.stringify([{ fieldId: tags.id, value: "red" }]) })
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => done(null, Buffer.concat(chunks)));
      });
    const sheet = strFromU8(unzipSync(new Uint8Array(res.body as Buffer))["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain(">Red<");
    expect(sheet).toContain("<v>7</v>");
    expect(sheet).toContain(">=1+1<");
    expect(sheet).not.toContain("<f>");
    expect(sheet).not.toContain("Ben");
  });
});

describe("auto-archive", () => {
  it("hides old responses, keeps pending ones, and respects a restore", async () => {
    const { auth, form, add, list } = await setup();
    const old = await add("Old", "red", 100);
    await add("Waiting", "red", 100, "PENDING");
    await add("New", "red", 0);

    await auth(request(app).patch(`/api/forms/${form.id}`)).send({ archiveAfterDays: 30 });
    expect((await list()).body.total).toBe(2);
    expect((await list({ archived: "1" })).body.total).toBe(1);
    expect(await prisma.response.count()).toBe(3);

    const restored = await auth(request(app).post(`/api/forms/${form.id}/responses/${old.id}/restore`));
    expect(restored.status).toBe(204);
    expect((await list()).body.total).toBe(3);
  });
});

describe("statistics", () => {
  it("reports counts, conversion and completion time", async () => {
    const { auth, form } = await setup();
    await request(app).post(`/api/public/forms/${form.slug}/view`);
    await request(app).post(`/api/public/forms/${form.slug}/view`);
    await request(app).post(`/api/public/forms/${form.slug}/responses`).send({ answers: [], durationSeconds: 40 });

    const { stats } = (await auth(request(app).get(`/api/forms/${form.id}/stats?tzOffset=-480`))).body;
    expect(stats).toMatchObject({ total: 1, views: 2, conversionRate: 0.5, averageSeconds: 40 });
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.at(-1).count).toBe(1);
    expect(stats.monthly.at(-1).count).toBe(1);
  });

  it("is hidden from people without access to the form", async () => {
    const { form } = await setup();
    const other = await request(app)
      .post("/api/auth/register")
      .send({ name: "X", email: "x@example.com", password: "correcthorse123" });
    const res = await request(app)
      .get(`/api/forms/${form.id}/stats`)
      .set("Authorization", `Bearer ${other.body.accessToken}`);
    expect(res.status).toBe(404);
  });
});
