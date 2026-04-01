from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from prisma import Prisma

from app.dependencies import get_current_admin, get_current_user, get_db
from app.schemas.room import RoomCreate, RoomResponse, RoomUpdate
from app.services import room_service

router = APIRouter(prefix="/rooms", tags=["rooms"])


def _to_room_response(r) -> dict:
    return {
        "id": r.id,
        "building_name": r.building.name,
        "building": r.building.code,
        "room_no": r.roomNo,
        "capacity": r.capacity,
    }


@router.get("/", response_model=list[RoomResponse])
async def list_rooms(
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    rooms = await room_service.list_rooms(db, current_user.id)
    return [_to_room_response(r) for r in rooms]


@router.post("/", response_model=RoomResponse, status_code=201)
async def create_room(
    body: RoomCreate,
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    r = await room_service.create_room(
        building_name=body.building_name,
        building=body.building,
        room_no=body.room_no,
        capacity=body.capacity,
        user_id=current_user.id,
        db=db,
    )
    return _to_room_response(r)


@router.patch("/{room_id}", response_model=RoomResponse)
async def update_room(
    room_id: str,
    body: RoomUpdate,
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    r = await room_service.update_room(
        room_id, body.model_dump(exclude_none=True), current_user.id, db
    )
    return _to_room_response(r)


@router.delete("/{room_id}", status_code=204)
async def delete_room(
    room_id: str,
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    await room_service.delete_room(room_id, current_user.id, db)


@router.post("/upload", response_model=dict)
async def upload_rooms(
    file: UploadFile = File(...),
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    """Upload a CSV/XLSX file to bulk-upsert rooms for this admin account."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file provided")
    contents = await file.read()
    count = await room_service.upload_rooms(contents, file.filename, current_user.id, db)
    return {"message": f"Imported {count} rooms from file", "count": count}
