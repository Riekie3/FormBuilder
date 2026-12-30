import { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "../lib/jwt";
import { isSuperAdmin } from "../lib/permissions";
import { prisma } from "../lib/prisma";
import { asyncHandler, HttpError } from "./errorHandler";

// The account is looked up on every request so that deactivating someone takes
// effect at once, not when their access token expires.
export const requireAuth = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing access token" });
  }

  const token = header.slice("Bearer ".length);
  let userId: string;
  try {
    userId = verifyAccessToken(token).sub;
  } catch {
    return res.status(401).json({ error: "Invalid or expired access token" });
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { deactivatedAt: true } });
  if (!user || user.deactivatedAt) {
    return res.status(401).json({ error: "This account is no longer active" });
  }
  req.userId = userId;
  next();
});

// Must run after requireAuth.
export const requireSuperAdmin = asyncHandler(async (req, res, next) => {
  const ok = await isSuperAdmin(req.userId!);
  if (!ok) {
    throw new HttpError(403, "Admin access required");
  }
  next();
});
