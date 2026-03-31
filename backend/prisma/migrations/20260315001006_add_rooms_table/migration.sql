-- CreateTable
CREATE TABLE "rooms" (
    "id" TEXT NOT NULL,
    "building_name" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "room_no" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rooms_building_room_no_key" ON "rooms"("building", "room_no");
