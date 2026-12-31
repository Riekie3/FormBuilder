import { prisma } from "./prisma";
import { archiveOldResponses } from "./archive";

const DRAFT_TTL_DAYS = 90;
const ACTIVITY_TTL_DAYS = 365;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

// Spent login tokens and abandoned "finish later" drafts would otherwise pile
// up forever.
export async function removeStaleRows() {
  const now = new Date();
  await prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }] } });
  await prisma.activityLog.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - ACTIVITY_TTL_DAYS * 24 * 60 * 60 * 1000) } },
  });
  await prisma.draftResponse.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - DRAFT_TTL_DAYS * 24 * 60 * 60 * 1000) } },
  });
}

export function scheduleCleanup() {
  const run = () =>
    removeStaleRows()
      .then(() => archiveOldResponses())
      .catch((err) => console.error("Cleanup failed", err));
  run();
  setInterval(run, INTERVAL_MS).unref();
}
