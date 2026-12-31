import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, makeSuperAdmin, resetDb } from "./helpers";
import { base32Encode, codeAt, currentStep } from "../src/lib/totp";
import { prisma } from "../src/lib/prisma";

beforeEach(async () => {
  await resetDb();
});

const PASSWORD = "correcthorse123";

async function account(email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/register").send({ name: email, email, password: PASSWORD });
  const id: string = res.body.user.id;
  const auth = (r: request.Test) => r.set("Authorization", `Bearer ${res.body.accessToken}`);
  return { agent, id, auth };
}

const login = (email: string, code?: string) =>
  request(app).post("/api/auth/login").send({ email, password: PASSWORD, code });

// Turns 2FA on. `next()` gives a code not used yet (one time step later).
async function enrolled(email = "a@example.com") {
  const user = await account(email);
  const setup = await user.auth(user.agent.post("/api/auth/2fa/setup")).send({ password: PASSWORD });
  const secret: string = setup.body.secret;
  const enabled = await user
    .auth(user.agent.post("/api/auth/2fa/enable"))
    .send({ code: codeAt(secret, currentStep()) });
  expect(enabled.status).toBe(200);
  return { ...user, secret, recovery: enabled.body.recoveryCodes as string[], next: () => codeAt(secret, currentStep() + 1) };
}

describe("one-time codes", () => {
  it("matches the RFC 6238 test values", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(codeAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(codeAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
    expect(codeAt(secret, Math.floor(2000000000 / 30))).toBe("279037");
  });
});

describe("two-factor sign-in", () => {
  it("asks for a code, and accepts each code only once", async () => {
    const { next } = await enrolled();
    const first = await login("a@example.com");
    expect(first.body).toEqual({ twoFactorRequired: true });
    expect(first.headers["set-cookie"]).toBeUndefined();

    const code = next();
    expect((await login("a@example.com", code)).body.user.twoFactorEnabled).toBe(true);
    expect((await login("a@example.com", code)).status).toBe(400);
  });

  it("never stores the secret readably", async () => {
    const { id, secret } = await enrolled();
    const row = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(row.totpSecret).not.toContain(secret);
  });

  it("takes a recovery code once, however it is typed", async () => {
    const { recovery } = await enrolled();
    const typed = recovery[0].toUpperCase().replace("-", " ");
    expect((await login("a@example.com", typed)).status).toBe(200);
    expect((await login("a@example.com", recovery[0])).status).toBe(400);
  });

  it("locks after five wrong codes, even for a right one", async () => {
    const { next } = await enrolled();
    for (let i = 0; i < 5; i++) expect((await login("a@example.com", "not-a-code")).status).toBe(400);
    expect((await login("a@example.com", next())).status).toBe(429);
  });

  it("needs the password to set up, and password plus code to turn off", async () => {
    const plain = await account("b@example.com");
    const wrong = await plain.auth(plain.agent.post("/api/auth/2fa/setup")).send({ password: "nope-nope" });
    expect(wrong.status).toBe(400);

    const user = await enrolled();
    const off = (code: string) => user.auth(user.agent.post("/api/auth/2fa/disable")).send({ password: PASSWORD, code });
    expect((await off("000000x")).status).toBe(400);
    expect((await off(user.next())).status).toBe(204);
    expect((await login("a@example.com")).body.accessToken).toBeTypeOf("string");
  });

  it("can be reset by an admin for someone who lost their phone", async () => {
    const admin = await account("admin@example.com");
    await makeSuperAdmin(admin.id);
    const user = await enrolled();
    const res = await admin.auth(admin.agent.patch(`/api/admin/users/${user.id}`)).send({ resetTwoFactor: true });
    expect(res.body.user.twoFactor).toBe(false);
    expect((await login("a@example.com")).body.accessToken).toBeTypeOf("string");
    expect((await user.agent.post("/api/auth/refresh")).status).toBe(401);
  });
});

describe("activity log", () => {
  it("records who did what, groups autosaves, and is for admins only", async () => {
    const admin = await account("admin@example.com");
    await makeSuperAdmin(admin.id);
    const form = (await admin.auth(admin.agent.post("/api/forms")).send({ title: "Survey" })).body.form;
    for (const title of ["S", "Su", "Sur"]) await admin.auth(admin.agent.patch(`/api/forms/${form.id}`)).send({ description: title });
    await admin.auth(admin.agent.delete(`/api/forms/${form.id}`));

    const list = (search = "") => admin.auth(admin.agent.get("/api/admin/activity")).query({ search });
    const all = (await list()).body.entries.map((e: { action: string }) => e.action);
    expect(all).toEqual(expect.arrayContaining(["Signed in", "Created form", "Deleted form"]));
    expect(all.filter((a: string) => a === "Edited form")).toHaveLength(1);
    expect((await list("deleted form")).body.total).toBe(1);

    const other = await account("b@example.com");
    expect((await other.auth(other.agent.get("/api/admin/activity"))).status).toBe(403);
  });
});
