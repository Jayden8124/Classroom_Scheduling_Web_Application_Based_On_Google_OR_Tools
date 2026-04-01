-- ============================================================
-- Migration: normalize_building_table
-- 1. Extract Building table from Room (fix 3NF violation)
-- 2. Fix Schedule → User cascade to SET NULL
-- 3. Add performance indexes
-- ============================================================

-- Step 1: Create buildings table
CREATE TABLE "buildings" (
    "id"             TEXT NOT NULL,
    "code"           TEXT NOT NULL,
    "name"           TEXT NOT NULL,
    "created_by_id"  TEXT NOT NULL,
    "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "buildings_code_created_by_id_key"
    ON "buildings"("code", "created_by_id");

ALTER TABLE "buildings"
    ADD CONSTRAINT "buildings_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Step 2: Backfill buildings from distinct (building, building_name, created_by_id) tuples in rooms
INSERT INTO "buildings" ("id", "code", "name", "created_by_id", "created_at", "updated_at")
SELECT
    gen_random_uuid()::text,
    r."building",
    r."building_name",
    r."created_by_id",
    NOW(),
    NOW()
FROM (
    SELECT DISTINCT "building", "building_name", "created_by_id"
    FROM "rooms"
) r
ON CONFLICT ("code", "created_by_id") DO NOTHING;

-- Step 3: Add building_id column (nullable during backfill)
ALTER TABLE "rooms" ADD COLUMN "building_id" TEXT;

-- Step 4: Populate building_id by matching on (code, created_by_id)
UPDATE "rooms" r
SET "building_id" = b."id"
FROM "buildings" b
WHERE r."building" = b."code"
  AND r."created_by_id" = b."created_by_id";

-- Step 5: Make building_id NOT NULL and add FK constraint
ALTER TABLE "rooms" ALTER COLUMN "building_id" SET NOT NULL;

ALTER TABLE "rooms"
    ADD CONSTRAINT "rooms_building_id_fkey"
    FOREIGN KEY ("building_id") REFERENCES "buildings"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Step 6: Swap unique constraint (building string → building_id FK)
ALTER TABLE "rooms" DROP CONSTRAINT "rooms_building_room_no_created_by_id_key";

ALTER TABLE "rooms"
    ADD CONSTRAINT "rooms_building_id_room_no_created_by_id_key"
    UNIQUE ("building_id", "room_no", "created_by_id");

-- Step 7: Drop the now-redundant denormalized columns
ALTER TABLE "rooms" DROP COLUMN "building";
ALTER TABLE "rooms" DROP COLUMN "building_name";

-- Step 8: Fix Schedule → User cascade (RESTRICT → SET NULL, make nullable)
ALTER TABLE "schedules" DROP CONSTRAINT "schedules_created_by_id_fkey";
ALTER TABLE "schedules" ALTER COLUMN "created_by_id" DROP NOT NULL;
ALTER TABLE "schedules"
    ADD CONSTRAINT "schedules_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Step 9: Add performance indexes
-- schedule_entries: composite indexes for timetable rendering and department grouping
CREATE INDEX "schedule_entries_schedule_id_day_idx"
    ON "schedule_entries"("schedule_id", "day");

CREATE INDEX "schedule_entries_schedule_id_department_idx"
    ON "schedule_entries"("schedule_id", "department");

-- schedules: admin history list and user published listing
CREATE INDEX "schedules_created_by_id_created_at_idx"
    ON "schedules"("created_by_id", "created_at");

CREATE INDEX "schedules_published_created_at_idx"
    ON "schedules"("published", "created_at");

-- refresh_tokens: token validation + cleanup queries
CREATE INDEX "refresh_tokens_user_id_expires_at_idx"
    ON "refresh_tokens"("user_id", "expires_at");

-- password_reset_tokens: user-scoped lookups
CREATE INDEX "password_reset_tokens_user_id_idx"
    ON "password_reset_tokens"("user_id");
