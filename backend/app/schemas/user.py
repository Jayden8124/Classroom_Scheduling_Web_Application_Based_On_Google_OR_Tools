from datetime import datetime

from pydantic import BaseModel, EmailStr


class UserResponse(BaseModel):
    id: str
    email: str
    title: str | None = None
    first_name: str
    last_name: str
    department: str | None
    program: str | None = None
    role: str
    avatar_url: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class UpdateProfileRequest(BaseModel):
    title: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    department: str | None = None
    program: str | None = None


class UpdateUserRoleRequest(BaseModel):
    role: str  # "ADMIN" | "USER"
