-- AlterTable
ALTER TABLE "Form" ADD COLUMN     "archiveAfterDays" INTEGER;

-- AlterTable
ALTER TABLE "Response" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "durationSeconds" INTEGER,
ADD COLUMN     "keepActive" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "FormView" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FormView_formId_createdAt_idx" ON "FormView"("formId", "createdAt");

-- AddForeignKey
ALTER TABLE "FormView" ADD CONSTRAINT "FormView_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE CASCADE ON UPDATE CASCADE;
