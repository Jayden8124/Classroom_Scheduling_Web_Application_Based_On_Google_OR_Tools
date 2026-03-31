-- DropIndex
DROP INDEX "rooms_building_room_no_key";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "program" TEXT,
ADD COLUMN     "title" TEXT;
