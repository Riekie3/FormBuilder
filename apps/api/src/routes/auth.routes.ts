import { Router, type Request } from "express";
import type { User } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { signAccessToken } from "../lib/jwt";
import { generateOpaqueToken, sha256Hex } from "../lib/hash";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { authRateLimit } from "../middleware/rateLimit";
import { env } from "../env";
import { findUserByEmail, hashPassword, passwordSchema, revokeSessions } from "../lib/users";
import { logActivity } from "../lib/activity";
import { checkSecondFactor, newRecoveryCodes, NO_TWO_FACTOR } from "../lib/twoFactor";
import { matchStep, newSecret, open, seal } from "../lib/totp";
import QRCode from "qrcode";
import type { AuthUserDto } from "@sfb/shared";

export const authRouter = Router();

const REFRESH_COOKIE_NAME = "sfb_refresh";
const REFRESH_COOKIE_PATH = "/api/auth";
// Two tabs, or a reload, can send a token that was exchanged moments ago.
const REUSE_GRACE_MS = 10_000;

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  // From an authenticator app, or a recovery code.
  code: z.string().trim().max(40).optional(),
});

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: REFRESH_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

// Pass the family when exchanging a token; signing in starts a new one.
async function issueTokens(userId: string, familyId?: string) {
  const accessToken = signAccessToken(userId);
  const refreshToken = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: { userId, familyId, tokenHash: sha256Hex(refreshToken), expiresAt },
  });

  return { accessToken, refreshToken };
}

function toAuthUserDto(user: User): AuthUserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isSuperAdmin: user.isSuperAdmin,
    twoFactorEnabled: Boolean(user.totpSecret),
  };
}

// The sign-in the request's cookie belongs to, if it is this user's.
async function currentFamily(req: Request, userId: string) {
  const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const stored = token ? await prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(token) } }) : null;
  return stored?.userId === userId ? stored.familyId : undefined;
}

authRouter.post(
  "/login",
  authRateLimit,
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);

    const user = await findUserByEmail(body.email);
    if (!user) {
      throw new HttpError(401, "Invalid email or password");
    }

    const valid = await bcrypt.compare(body.password, user.passwordHash);
    if (!valid) {
      throw new HttpError(401, "Invalid email or password");
    }
    // Said only to someone who knows the password.
    if (user.deactivatedAt) {
      throw new HttpError(403, "This account has been deactivated");
    }
    if (user.totpSecret) {
      if (!body.code) return void res.json({ twoFactorRequired: true });
      await checkSecondFactor(user, body.code);
    }

    const { accessToken, refreshToken } = await issueTokens(user.id);
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions());
    await logActivity(user.id, "Signed in");
    res.json({ user: toAuthUserDto(user), accessToken });
  }),
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new HttpError(401, "Missing refresh token");
    }

    const tokenHash = sha256Hex(token);
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
      throw new HttpError(401, "Refresh token is invalid or expired");
    }

    // An exchanged token coming back later means two parties hold it, and we
    // can't tell which is the owner: end that sign-in for both.
    if (stored.rotatedAt && Date.now() - stored.rotatedAt.getTime() > REUSE_GRACE_MS) {
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await logActivity(stored.userId, "Sign-in ended: old login token reused");
      res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
      throw new HttpError(401, "Refresh token is invalid or expired");
    }

    // Rotate. The first exchange sets the time the grace period counts from.
    await prisma.refreshToken.updateMany({ where: { id: stored.id, rotatedAt: null }, data: { rotatedAt: new Date() } });

    const user = await prisma.user.findUnique({ where: { id: stored.userId } });
    if (!user || user.deactivatedAt) {
      res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
      throw new HttpError(401, "This account is no longer active");
    }

    const { accessToken, refreshToken } = await issueTokens(user.id, stored.familyId);
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions());
    res.json({ user: toAuthUserDto(user), accessToken });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (token) {
      // The whole sign-in, including anything still inside the grace period.
      const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(token) } });
      if (stored) {
        await prisma.refreshToken.updateMany({
          where: { familyId: stored.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }
    res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
    res.status(204).send();
  }),
);

const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

authRouter.post(
  "/password",
  authRateLimit,
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = changePasswordSchema.parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
    // 400, not 401: the session is fine, only the typed password is wrong.
    if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
      throw new HttpError(400, "Your current password is wrong");
    }
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
    await revokeSessions(user.id, await currentFamily(req, user.id));
    await logActivity(user.id, "Changed their password");
    res.status(204).send();
  }),
);

// --- Two-factor sign-in ------------------------------------------------------

// A borrowed, signed-in browser must not be able to change these.
async function confirmPassword(userId: string, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new HttpError(400, "Your password is wrong");
  return user;
}

authRouter.post(
  "/2fa/setup",
  authRateLimit,
  requireAuth,
  asyncHandler(async (req, res) => {
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
    const user = await confirmPassword(req.userId!, password);
    if (user.totpSecret) throw new HttpError(409, "Two-factor sign-in is already on");

    const secret = newSecret();
    await prisma.user.update({ where: { id: user.id }, data: { totpPending: seal(secret) } });
    const label = encodeURIComponent(`Smart Form Builder:${user.email}`);
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("Smart Form Builder")}`;
    res.json({ secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 200 }) });
  }),
);

authRouter.post(
  "/2fa/enable",
  authRateLimit,
  requireAuth,
  asyncHandler(async (req, res) => {
    const { code } = z.object({ code: z.string().trim() }).parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId } });
    const secret = user.totpPending ? open(user.totpPending) : null;
    if (user.totpSecret || !secret) throw new HttpError(409, "Start setting up two-factor sign-in again");
    const step = matchStep(secret, code);
    if (step === null) throw new HttpError(400, "That code isn't right. Check your phone's clock and try the next one.");

    const { codes, hashes } = newRecoveryCodes();
    await prisma.user.update({
      where: { id: user.id },
      data: { ...NO_TWO_FACTOR, totpSecret: user.totpPending, totpLastStep: step, recoveryCodes: hashes },
    });
    await revokeSessions(user.id, await currentFamily(req, user.id));
    await logActivity(user.id, "Turned on 2FA");
    res.json({ recoveryCodes: codes });
  }),
);

authRouter.post(
  "/2fa/disable",
  authRateLimit,
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = z.object({ password: z.string().min(1), code: z.string().trim().min(1).max(40) }).parse(req.body);
    const user = await confirmPassword(req.userId!, body.password);
    if (!user.totpSecret) throw new HttpError(409, "Two-factor sign-in is already off");
    await checkSecondFactor(user, body.code);
    await prisma.user.update({ where: { id: user.id }, data: NO_TWO_FACTOR });
    await logActivity(user.id, "Turned off 2FA");
    res.status(204).send();
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) {
      throw new HttpError(404, "User not found");
    }
    res.json({ user: toAuthUserDto(user) });
  }),
);
