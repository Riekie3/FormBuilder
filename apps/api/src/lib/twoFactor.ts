import { randomBytes } from "crypto";
import type { User } from "@prisma/client";
import { prisma } from "./prisma";
import { sha256Hex } from "./hash";
import { matchStep, open } from "./totp";
import { logActivity } from "./activity";
import { HttpError } from "../middleware/errorHandler";

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

// Everything that turns 2FA off for an account.
export const NO_TWO_FACTOR = {
  totpSecret: null,
  totpPending: null,
  totpLastStep: null,
  totpFailures: 0,
  totpLockedUntil: null,
  recoveryCodes: [] as string[],
};

const normalise = (code: string) => code.toLowerCase().replace(/[^0-9a-f]/g, "");

export function newRecoveryCodes() {
  const codes = Array.from({ length: 10 }, () => randomBytes(5).toString("hex").replace(/(.{5})/, "$1-"));
  return { codes, hashes: codes.map((c) => sha256Hex(normalise(c))) };
}

// Uses up one TOTP time step or one recovery code. Each attempt is counted
// before it is checked, so parallel guesses can't get past the limit.
async function consume(user: User, code: string): Promise<boolean> {
  const step = user.totpSecret ? matchStep(open(user.totpSecret) ?? "", code.replace(/\s/g, "")) : null;
  if (step !== null) {
    // A code that has been used once is no use to anyone watching.
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }

  const hash = sha256Hex(normalise(code));
  if (!user.recoveryCodes.includes(hash)) return false;
  const removed = await prisma.$executeRaw`
    UPDATE "User" SET "recoveryCodes" = array_remove("recoveryCodes", ${hash})
    WHERE id = ${user.id} AND ${hash} = ANY("recoveryCodes")`;
  if (removed === 1) await logActivity(user.id, "Used a recovery code", user.email);
  return removed === 1;
}

export async function checkSecondFactor(user: User, code: string): Promise<void> {
  const locked = () => new HttpError(429, "Too many wrong codes. Try again in 15 minutes.");
  if (user.totpLockedUntil) {
    if (user.totpLockedUntil > new Date()) throw locked();
    await prisma.user.update({ where: { id: user.id }, data: { totpFailures: 0, totpLockedUntil: null } });
  }
  const { count } = await prisma.user.updateMany({
    where: { id: user.id, totpFailures: { lt: MAX_FAILURES } },
    data: { totpFailures: { increment: 1 } },
  });
  if (count === 0) throw locked();

  if (await consume(user, code)) {
    await prisma.user.update({ where: { id: user.id }, data: { totpFailures: 0 } });
    return;
  }

  const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { totpFailures: true } });
  if (after.totpFailures >= MAX_FAILURES) {
    await prisma.user.update({ where: { id: user.id }, data: { totpLockedUntil: new Date(Date.now() + LOCK_MS) } });
    await logActivity(user.id, "Locked after wrong 2FA codes", user.email);
  }
  throw new HttpError(400, "That code isn't right");
}
