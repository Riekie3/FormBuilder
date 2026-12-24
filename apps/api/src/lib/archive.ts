import { prisma } from "./prisma";

/**
 * Hides responses older than their form's archive age. Nothing is deleted.
 * Responses waiting for approval, and ones someone restored, stay put.
 */
export async function archiveOldResponses(formId?: string) {
  const forms = await prisma.form.findMany({
    where: { ...(formId ? { id: formId } : {}), archiveAfterDays: { not: null } },
    select: { id: true, archiveAfterDays: true },
  });
  const now = Date.now();
  for (const form of forms) {
    await prisma.response.updateMany({
      where: {
        formId: form.id,
        archivedAt: null,
        keepActive: false,
        submittedAt: { lt: new Date(now - form.archiveAfterDays! * 24 * 60 * 60 * 1000) },
        OR: [{ status: null }, { status: { in: ["APPROVED", "REJECTED"] } }],
      },
      data: { archivedAt: new Date(now) },
    });
  }
}
