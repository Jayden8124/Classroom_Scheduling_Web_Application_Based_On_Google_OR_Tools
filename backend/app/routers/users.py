from fastapi import APIRouter, Depends, File, UploadFile
from prisma import Prisma

from app.dependencies import get_current_user, get_db
from app.schemas.user import UpdateProfileRequest, UserResponse
from app.services import user_service

router = APIRouter(prefix="/users", tags=["users"])


def _to_user_response(user) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "title": user.title,
        "first_name": user.firstName,
        "last_name": user.lastName,
        "department": user.department,
        "program": user.program,
        "role": user.role if isinstance(user.role, str) else user.role.value,
        "avatar_url": user.avatarUrl,
        "created_at": user.createdAt,
    }


@router.get("/me", response_model=UserResponse)
async def get_me(current_user=Depends(get_current_user)):
    return _to_user_response(current_user)


@router.patch("/me", response_model=UserResponse)
async def update_me(
    data: UpdateProfileRequest,
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    user = await user_service.update_profile(current_user.id, data, db)
    return _to_user_response(user)


@router.post("/me/avatar", response_model=UserResponse)
async def upload_avatar(
    file: UploadFile = File(...),
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    user = await user_service.upload_avatar(current_user.id, file, db)
    return _to_user_response(user)

