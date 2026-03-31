import io
from pathlib import Path

import pandas as pd
from fastapi import HTTPException
from prisma import Prisma


async def list_rooms(db: Prisma, user_id: str):
    return await db.room.find_many(
        where={"createdById": user_id},
        order=[{"building": "asc"}, {"roomNo": "asc"}],
    )


async def create_room(
    building_name: str, building: str, room_no: str, capacity: int, user_id: str, db: Prisma
):
    existing = await db.room.find_unique(
        where={"building_roomNo_createdById": {"building": building, "roomNo": room_no, "createdById": user_id}}
    )
    if existing:
        raise HTTPException(status_code=409, detail="Room already exists")
    return await db.room.create(
        data={
            "buildingName": building_name,
            "building": building,
            "roomNo": room_no,
            "capacity": capacity,
            "createdById": user_id,
        }
    )


async def update_room(room_id: str, data: dict, user_id: str, db: Prisma):
    room = await db.room.find_unique(where={"id": room_id})
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    if room.createdById != user_id:
        raise HTTPException(status_code=403, detail="Access denied")
    update_data = {}
    if data.get("building_name") is not None:
        update_data["buildingName"] = data["building_name"]
    if data.get("building") is not None:
        update_data["building"] = data["building"]
    if data.get("room_no") is not None:
        update_data["roomNo"] = data["room_no"]
    if data.get("capacity") is not None:
        update_data["capacity"] = data["capacity"]
    return await db.room.update(where={"id": room_id}, data=update_data)


async def delete_room(room_id: str, user_id: str, db: Prisma):
    room = await db.room.find_unique(where={"id": room_id})
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    if room.createdById != user_id:
        raise HTTPException(status_code=403, detail="Access denied")
    await db.room.delete(where={"id": room_id})


async def upload_rooms(contents: bytes, filename: str, user_id: str, db: Prisma) -> int:
    """
    Parse an uploaded CSV/XLSX file and upsert rooms into DB, scoped to user_id.
    Expected columns: ชื่ออาคาร, อาคาร, ห้อง, จำนวนที่นั่ง
    Returns count of rows processed.
    """
    ext = Path(filename).suffix.lower()
    try:
        if ext == ".xlsx":
            df = pd.read_excel(io.BytesIO(contents), dtype=str)
        else:
            try:
                df = pd.read_csv(io.BytesIO(contents), dtype=str, encoding="utf-8-sig")
            except UnicodeDecodeError:
                df = pd.read_csv(io.BytesIO(contents), dtype=str, encoding="tis-620")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Cannot parse file: {exc}")

    required = {"ชื่ออาคาร", "อาคาร", "ห้อง", "จำนวนที่นั่ง"}
    missing = required - set(df.columns)
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing columns: {', '.join(missing)}. Expected: ชื่ออาคาร, อาคาร, ห้อง, จำนวนที่นั่ง",
        )

    # Delete all existing rooms for this user before importing new ones
    await db.room.delete_many(where={"createdById": user_id})

    count = 0
    for _, row in df.iterrows():
        building_name = str(row.get("ชื่ออาคาร", "")).strip()
        building = str(row.get("อาคาร", "")).strip()
        room_no = str(row.get("ห้อง", "")).strip()
        try:
            capacity = int(str(row.get("จำนวนที่นั่ง", "0")).strip())
        except ValueError:
            capacity = 0

        if not building or not room_no:
            continue

        await db.room.upsert(
            where={"building_roomNo_createdById": {
                "building": building,
                "roomNo": room_no,
                "createdById": user_id,
            }},
            data={
                "create": {
                    "buildingName": building_name,
                    "building": building,
                    "roomNo": room_no,
                    "capacity": capacity,
                    "createdById": user_id,
                },
                "update": {
                    "buildingName": building_name,
                    "capacity": capacity,
                },
            },
        )
        count += 1

    return count
