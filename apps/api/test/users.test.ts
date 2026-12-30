import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, makeSuperAdmin, resetDb } from "./helpers";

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

async function setup() {
  const admin = await account("admin@example.com");
  await makeSuperAdmin(admin.id);
  const member = await account("member@example.com");
  const patch = (id: string, body: object) => admin.auth(admin.agent.patch(`/api/admin/users/${id}`)).send(body);
  const login = (email: string, password = PASSWORD) => request(app).post("/api/auth/login").send({ email, password });
  return { admin, member, patch, login };
}

describe("deactivating an account", () => {
  it("cuts off the open session and sign-in, and can be undone", async () => {
    const { member, patch, login } = await setup();
    expect((await patch(member.id, { active: false })).body.user.active).toBe(false);

    expect((await member.auth(member.agent.get("/api/forms"))).status).toBe(401);
    expect((await member.agent.post("/api/auth/refresh")).status).toBe(401);
    expect((await login("member@example.com")).status).toBe(403);
    expect((await login("member@example.com", "wrong-password")).status).toBe(401);

    await patch(member.id, { active: true });
    expect((await login("member@example.com")).status).toBe(200);
  });
});

describe("editing an account", () => {
  it("renames, resets the password and signs the person out", async () => {
    const { member, patch, login } = await setup();
    const res = await patch(member.id, { name: "New Name", email: "Renamed@Example.com", password: "brand-new-pass" });
    expect(res.body.user).toMatchObject({ name: "New Name", email: "renamed@example.com" });
    expect((await member.agent.post("/api/auth/refresh")).status).toBe(401);
    expect((await login("renamed@example.com", "brand-new-pass")).status).toBe(200);
  });

  it("refuses a taken email and changes that would lock the admin out", async () => {
    const { admin, member, patch } = await setup();
    expect((await patch(member.id, { email: "ADMIN@example.com" })).status).toBe(409);
    expect((await patch(admin.id, { active: false })).status).toBe(400);
    expect((await patch(admin.id, { isSuperAdmin: false })).status).toBe(400);
    expect((await patch(admin.id, { password: "brand-new-pass" })).status).toBe(400);
  });

  it("is for admins only", async () => {
    const { admin, member } = await setup();
    const res = await member.auth(member.agent.patch(`/api/admin/users/${admin.id}`)).send({ active: false });
    expect(res.status).toBe(403);
  });
});

describe("changing your own password", () => {
  it("needs the current one, and signs out other sessions only", async () => {
    const { member, login } = await setup();
    const other = request.agent(app);
    await other.post("/api/auth/login").send({ email: "member@example.com", password: PASSWORD });
    const change = (currentPassword: string) =>
      member.auth(member.agent.post("/api/auth/password")).send({ currentPassword, newPassword: "brand-new-pass" });

    expect((await change("wrong-password")).status).toBe(400);
    expect((await change(PASSWORD)).status).toBe(204);
    expect((await other.post("/api/auth/refresh")).status).toBe(401);
    expect((await member.agent.post("/api/auth/refresh")).status).toBe(200);
    expect((await login("member@example.com")).status).toBe(401);
    expect((await login("member@example.com", "brand-new-pass")).status).toBe(200);
  });
});
