"""
Schedule service — orchestrates file upload and OR-Tools solver integration.

The actual CP-SAT solver logic lives in a separate module (solver/cp_sat_solver.py)
which you will implement with your Google OR-Tools model.
"""

import uuid
from pathlib import Path

import aiofiles
from fastapi import HTTPException, UploadFile
from prisma import Prisma
from prisma.enums import Role, ScheduleResult, ScheduleStatus

from app.config import settings
from app.solver.runner import parse_preview


ALLOWED_EXTENSIONS = {".csv", ".xlsx"}


async def _save_upload(file: UploadFile) -> Path:
    """Validate and save an uploaded file; return the saved path."""
    ext = Path(file.filename).suffix.lower() if file.filename else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Only .csv and .xlsx files are accepted")

    max_bytes = settings.max_file_size_mb * 1024 * 1024
    contents = await file.read()
    if len(contents) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File size must not exceed {settings.max_file_size_mb} MB",
        )

    upload_dir = Path(settings.upload_dir) / "schedules"
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4()}{ext}"
    filepath = upload_dir / filename

    async with aiofiles.open(filepath, "wb") as f:
        await f.write(contents)

    return filepath


async def preview_schedule(file: UploadFile) -> tuple[str, list[dict]]:
    """
    Save the uploaded file and parse course activities for the review table.
    Returns (file_token, activities) where file_token is the UUID filename.
    """
    filepath = await _save_upload(file)
    file_token = filepath.name  # e.g. "550e8400-e29b-41d4-a716-446655440000.csv"
    try:
        activities = await parse_preview(str(filepath))
    except ValueError as exc:
        filepath.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))
    return file_token, activities


async def create_schedule(
    name: str,
    objective: str | None,
    department: str | None,
    created_by_id: str,
    db: Prisma,
    file: UploadFile | None = None,
    file_token: str | None = None,
) -> tuple[str, str]:
    """
    Create a schedule DB record.
    Accepts either a direct file upload OR a file_token from a prior preview call.
    Returns (schedule_id, file_path).
    """
    if file_token:
        filepath = Path(settings.upload_dir) / "schedules" / file_token
        if not filepath.exists():
            raise HTTPException(status_code=400, detail="Invalid or expired file token")
    elif file:
        filepath = await _save_upload(file)
    else:
        raise HTTPException(status_code=400, detail="Either file or file_token is required")

    schedule = await db.schedule.create(
        data={
            "name": name,
            "objective": objective,
            "department": department,
            "filePath": str(filepath),
            "status": ScheduleStatus.PROCESSING,
            "result": ScheduleResult.UNKNOWN,
            "createdById": created_by_id,
        }
    )
    return schedule.id, str(filepath)


async def get_schedules(user_id: str, user_role: str, user_department: str | None, db: Prisma):
    """
    Admins see all schedules; regular users see only schedules assigned to their department.
    """
    if user_role == Role.ADMIN.value:
        where = {"createdById": user_id}
    else:
        # Users see all published schedules (not filtered by department)
        where = {"published": True}
    schedules = await db.schedule.find_many(
        where=where,
        include={"createdBy": True},
        order={"createdAt": "desc"},
    )
    return schedules


async def get_schedule_detail(schedule_id: str, user_id: str, user_role: str, db: Prisma):
    schedule = await db.schedule.find_unique(
        where={"id": schedule_id},
        include={"scheduleEntries": True, "createdBy": True},
    )

    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")

    if user_role != Role.ADMIN.value:
        # Users can view any published schedule
        if not schedule.published:
            raise HTTPException(status_code=403, detail="Access denied")

    return schedule


async def toggle_publish(schedule_id: str, db: Prisma):
    schedule = await db.schedule.find_unique(where={"id": schedule_id})
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")
    updated = await db.schedule.update(
        where={"id": schedule_id},
        data={"published": not schedule.published},
    )
    return updated


async def delete_schedule(schedule_id: str, db: Prisma):
    schedule = await db.schedule.find_unique(where={"id": schedule_id})
    if not schedule:
        raise HTTPException(status_code=404, detail="Schedule not found")

    if schedule.filePath:
        path = Path(schedule.filePath)
        if path.exists():
            path.unlink(missing_ok=True)

    await db.schedule.delete(where={"id": schedule_id})
