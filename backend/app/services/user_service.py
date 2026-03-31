import base64

from fastapi import HTTPException, UploadFile
from prisma import Prisma

from app.schemas.user import UpdateProfileRequest


async def get_user_by_id(user_id: str, db: Prisma):
    user = await db.user.find_unique(where={"id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


async def update_profile(user_id: str, data: UpdateProfileRequest, db: Prisma):
    update_data = {k: v for k, v in data.model_dump().items() if v is not None}

    if not update_data:
        raise HTTPException(status_code=400, detail="No fields to update")

    # Map snake_case to Prisma camelCase
    mapped = {}
    if "title" in update_data:
        mapped["title"] = update_data["title"]
    if "first_name" in update_data:
        mapped["firstName"] = update_data["first_name"]
    if "last_name" in update_data:
        mapped["lastName"] = update_data["last_name"]
    if "department" in update_data:
        mapped["department"] = update_data["department"]
    if "program" in update_data:
        mapped["program"] = update_data["program"]

    return await db.user.update(where={"id": user_id}, data=mapped)


async def upload_avatar(user_id: str, file: UploadFile, db: Prisma):
    allowed_types = {"image/jpeg", "image/png", "image/webp", "image/gif"}
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only image files are allowed (JPEG, PNG, WebP, GIF)")

    max_size = 5 * 1024 * 1024  # 5 MB
    contents = await file.read()
    if len(contents) > max_size:
        raise HTTPException(status_code=400, detail="File size must not exceed 5 MB")

    encoded = base64.b64encode(contents).decode("utf-8")
    avatar_url = f"data:{file.content_type};base64,{encoded}"
    return await db.user.update(where={"id": user_id}, data={"avatarUrl": avatar_url})
