-- AlterTable
ALTER TABLE "schedules" ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "solve_time_seconds" DOUBLE PRECISION,
ADD COLUMN     "solver_status" TEXT,
ADD COLUMN     "started_at" TIMESTAMP(3);
