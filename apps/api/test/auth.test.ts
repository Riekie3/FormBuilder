import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, resetDb } from "./helpers";
import { createApp } from "../src/app";
import { createUser } from "../src/lib/users";
import { prisma } from "../src/lib/prisma";

beforeEach(async () => {
  await resetDb();
});

const credentials = { name: "Ada Lovelace", email: "ada@example.com", password: "correcthorse123" };

describe("auth", () => {
  it("logs in and returns an access token + user profile", async () => {
    await createUser(credentials);
    const res = await request(app).post("/api/auth/login").send(credentials);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(credentials.email);
    expect(res.body.accessToken).toBeTypeOf("string");
    expect(res.headers["set-cookie"]?.[0]).toMatch(/sfb_refresh=/);
  });

  it("has no public sign-up", async () => {
    const res = await request(createApp()).post("/api/auth/register").send(credentials);
    expect(res.status).toBe(404);
  });

  it("rejects login with a wrong password", async () => {
    await request(app).post("/api/auth/register").send(credentials);
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: credentials.email, password: "wrong-password" });
    expect(res.status).toBe(401);
  });

  // Signs in and exchanges the first token once, returning both cookies.
  async function rotated() {
    const login = await request(app).post("/api/auth/register").send(credentials);
    const first: string[] = [login.headers["set-cookie"]].flat() as string[];
    const res = await refresh(first);
    expect(res.status).toBe(200);
    return { first, second: [res.headers["set-cookie"]].flat() as string[] };
  }
  const refresh = (cookie: string[]) => request(app).post("/api/auth/refresh").set("Cookie", cookie);
  const age = () =>
    prisma.refreshToken.updateMany({
      where: { rotatedAt: { not: null } },
      data: { rotatedAt: new Date(Date.now() - 60_000) },
    });

  it("lets a just-exchanged token through, for tabs that raced", async () => {
    const { first, second } = await rotated();
    expect((await refresh(first)).status).toBe(200);
    expect((await refresh(second)).status).toBe(200);
  });

  it("ends the whole sign-in when an old token is reused, and only that one", async () => {
    const { first, second } = await rotated();
    const elsewhere = await request(app).post("/api/auth/login").send(credentials);
    await age();

    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(second)).status).toBe(401);
    expect((await refresh([elsewhere.headers["set-cookie"]].flat() as string[])).status).toBe(200);
  });

  it("does not revive a signed-out token inside the grace period", async () => {
    const { first, second } = await rotated();
    await request(app).post("/api/auth/logout").set("Cookie", second);
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(second)).status).toBe(401);
  });

  it("rejects /me without a bearer token", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  it("returns the profile for /me with a valid bearer token", async () => {
    const registerRes = await request(app).post("/api/auth/register").send(credentials);
    const token = registerRes.body.accessToken as string;

    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(credentials.email);
  });
});
