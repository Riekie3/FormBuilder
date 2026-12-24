-- DropIndex
DROP INDEX "Response_formId_idx";

-- AlterTable
ALTER TABLE "Field" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Response_formId_submittedAt_idx" ON "Response"("formId", "submittedAt");
