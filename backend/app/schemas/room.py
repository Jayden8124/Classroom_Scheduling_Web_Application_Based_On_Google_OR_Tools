from pydantic import BaseModel


class RoomCreate(BaseModel):
    building_name: str
    building: str
    room_no: str
    capacity: int


class RoomUpdate(BaseModel):
    building_name: str | None = None
    building: str | None = None
    room_no: str | None = None
    capacity: int | None = None


class RoomResponse(BaseModel):
    id: str
    building_name: str
    building: str
    room_no: str
    capacity: int

    model_config = {"from_attributes": True}
