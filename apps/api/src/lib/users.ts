import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "./prisma";
import { env } from "../env";
import { HttpError } from "../middleware/errorHandler";

export const passwordSchema = z.string().min(8).max(200);

export const newUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(255),
  password: passwordSchema,
});

// Addresses are matched without regard to case; older accounts may have been
// stored with capitals.
export function findUserByEmail(email: string) {
  return prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

// Signs an account out everywhere, optionally keeping the session in use.
export function revokeSessions(userId: string, keepTokenHash?: string) {
  return prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null, ...(keepTokenHash ? { tokenHash: { not: keepTokenHash } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export async function createUser(data: z.infer<typeof newUserSchema>, isSuperAdmin = false) {
  if (await findUserByEmail(data.email)) {
    throw new HttpError(409, "An account with that email already exists");
  }
  const passwordHash = await hashPassword(data.password);
  return prisma.user.create({
    data: { name: data.name, email: data.email.toLowerCase(), passwordHash, isSuperAdmin },
  });
}

export async function createFirstAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || (await prisma.user.count()) > 0) return;
  const data = newUserSchema.parse({ name: "Administrator", email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });
  await createUser(data, true);
  console.log(`Created the first administrator: ${data.email}`);
}
