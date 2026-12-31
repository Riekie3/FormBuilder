import { prisma } from "./prisma";

const REPEAT_MS = 10 * 60 * 1000;

// Who did what. Names are copied in, so entries still make sense after an
// account is renamed. A failure to write never fails the action itself.
export async function logActivity(actorId: string, action: string, detail = "", options: { coalesce?: boolean } = {}) {
  try {
    // Autosave sends many small changes; record one per sitting.
    if (options.coalesce) {
      const recent = await prisma.activityLog.findFirst({
        where: { actorId, action, detail, createdAt: { gt: new Date(Date.now() - REPEAT_MS) } },
      });
      if (recent) return;
    }
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } });
    await prisma.activityLog.create({
      data: { actorId, actorName: actor?.name ?? "Unknown", actorEmail: actor?.email ?? "", action, detail },
    });
  } catch (err) {
    console.error("Couldn't record activity", err);
  }
}
