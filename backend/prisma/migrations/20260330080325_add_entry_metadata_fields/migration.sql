-- AlterTable
ALTER TABLE "schedule_entries" ADD COLUMN     "credit" INTEGER,
ADD COLUMN     "lps" TEXT,
ADD COLUMN     "pair_group" TEXT,
ADD COLUMN     "program" TEXT,
ADD COLUMN     "subject_group" TEXT,
ADD COLUMN     "year" TEXT;

-- CreateIndex
CREATE INDEX "schedule_entries_schedule_id_idx" ON "schedule_entries"("schedule_id");

-- CreateIndex
CREATE INDEX "schedule_entries_course_id_idx" ON "schedule_entries"("course_id");
