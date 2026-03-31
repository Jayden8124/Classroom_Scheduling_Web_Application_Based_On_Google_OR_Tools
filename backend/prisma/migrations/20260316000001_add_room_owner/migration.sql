-- Delete existing rooms that have no owner (they are no longer valid)
DELETE FROM "rooms";

-- Drop old unique constraint
ALTER TABLE "rooms" DROP CONSTRAINT IF EXISTS "rooms_building_room_no_key";

-- Add created_by_id column (NOT NULL — all remaining rows deleted above)
ALTER TABLE "rooms" ADD COLUMN "created_by_id" TEXT NOT NULL;

-- Add foreign key constraint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Add new unique constraint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_building_room_no_created_by_id_key"
  UNIQUE ("building", "room_no", "created_by_id");
