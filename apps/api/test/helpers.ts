import { prisma } from "../src/lib/prisma";
import { createApp } from "../src/app";
import express from "express";
import { createUser } from "../src/lib/users";

// There is no public sign-up, but almost every test needs a fresh account:
// this test-only route creates one and then runs the real login.
export const app = express();
app.post("/api/auth/register", express.json(), async (req, res, next) => {
  try {
    await createUser(req.body);
    req.url = "/api/auth/login";
    next();
  } catch (err) {
    next(err);
  }
});
app.use(createApp());

export async function resetDb() {
  await prisma.answer.deleteMany();
  await prisma.response.deleteMany();
  await prisma.field.deleteMany();
  await prisma.form.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.role.deleteMany();
  await prisma.department.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.activityLog.deleteMany();
  await prisma.user.deleteMany();
}

export async function makeSuperAdmin(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { isSuperAdmin: true } });
}
