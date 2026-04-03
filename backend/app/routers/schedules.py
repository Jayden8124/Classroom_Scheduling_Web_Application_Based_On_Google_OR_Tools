import json

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from prisma import Prisma

from app.dependencies import get_current_admin, get_current_user, get_db
from app.schemas.auth import MessageResponse
from app.schemas.schedule import ScheduleDetailResponse, SchedulePreviewResponse, ScheduleResponse
from app.services import schedule_service
from app.services.auto_map_service import auto_map_activities
from app.solver.runner import run_solver_task

router = APIRouter(prefix="/schedules", tags=["schedules"])


def _normalize_schedule_entry_room_fields(
    building: str | None,
    room: str | None,
    day: str | None,
    time: str | None,
) -> tuple[str, str]:
    building_text = str(building or "").strip()
    room_text = str(room or "").strip()
    placeholder_values = {"online", "timeonly", "time only", "unassigned", "-"}

    if room_text.lower() == "standing" or building_text.lower() == "standing":
        return "", "Standing"
    if room_text.lower() == "time only" or building_text.lower() == "time only":
        return "", "Time Only"
    if room_text.lower() == "unscheduled" or building_text.lower() == "unscheduled":
        return "", "Unscheduled"

    is_placeholder = (
        not building_text and not room_text
        or building_text.lower() in placeholder_values
        or room_text.lower() in placeholder_values
    )
    if not is_placeholder:
        return building_text, room_text

    if str(day or "").strip() or str(time or "").strip():
        return "", "Time Only"
    return "", "Standing"


def _to_schedule_response(s) -> dict:
    created_by_name = None
    if hasattr(s, "createdBy") and s.createdBy:
        created_by_name = f"{s.createdBy.firstName} {s.createdBy.lastName}"
    return {
        "id": s.id,
        "name": s.name,
        "status": s.status if isinstance(s.status, str) else s.status.value,
        "result": s.result if isinstance(s.result, str) else s.result.value,
        "solver_status": s.solverStatus,
        "objective": s.objective,
        "department": s.department,
        "published": s.published,
        "started_at": s.startedAt,
        "completed_at": s.completedAt,
        "solve_time_seconds": s.solveTimeSeconds,
        "gap_percentage": s.gapPercentage,
        "error_message": s.errorMessage,
        "created_at": s.createdAt,
        "created_by_id": s.createdById,
        "created_by_name": created_by_name,
    }


@router.get("/", response_model=list[ScheduleResponse])
async def list_schedules(
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    schedules = await schedule_service.get_schedules(
        current_user.id,
        current_user.role if isinstance(current_user.role, str) else current_user.role.value,
        current_user.department,
        db,
    )
    return [_to_schedule_response(s) for s in schedules]


@router.get("/{schedule_id}", response_model=ScheduleDetailResponse)
async def get_schedule(
    schedule_id: str,
    current_user=Depends(get_current_user),
    db: Prisma = Depends(get_db),
):
    s = await schedule_service.get_schedule_detail(
        schedule_id, current_user.id, current_user.role if isinstance(current_user.role, str) else current_user.role.value, db
    )

    result = _to_schedule_response(s)
    entries = []
    for e in (s.scheduleEntries or []):
        building, room = _normalize_schedule_entry_room_fields(
            e.building,
            e.room,
            e.day,
            e.time,
        )
        entries.append(
            {
                "id": e.id,
                "course_id": e.courseId,
                "section": e.section,
                "type": e.type,
                "subject_name_eng": e.subjectNameEng,
                "teacher_name": e.teacherName,
                "department": e.department,
                "program": e.program,
                "year": e.year,
                "credit": e.credit,
                "lps": e.lps,
                "subject_group": e.subjectGroup,
                "pair_group": e.pairGroup,
                "day": e.day,
                "time": e.time,
                "building": building,
                "room": room,
            }
        )
    result["entries"] = entries
    return result


@router.post("/preview", response_model=SchedulePreviewResponse, status_code=200)
async def preview_schedule(
    file: UploadFile = File(...),
    _=Depends(get_current_admin),
):
    """
    Upload a CSV/XLSX and parse course activities for the review table.
    Returns a file_token (use it in POST /schedules/) and a list of activities.
    Admin only.
    """
    file_token, activities = await schedule_service.preview_schedule(file)
    return {"file_token": file_token, "activities": activities}


@router.post("/", response_model=dict, status_code=202)
async def create_schedule(
    background_tasks: BackgroundTasks,
    name: str = Form(...),
    objective: str | None = Form(None),
    department: str | None = Form(None),
    file: UploadFile | None = File(None),
    file_token: str | None = Form(None),
    locked_rooms: str | None = Form(None),
    time_only_activity_ids: str | None = Form(None),
    standing_activity_ids: str | None = Form(None),
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    """
    Create a schedule and trigger the OR-Tools solver as a background task.
    Accepts either a direct file upload OR a file_token from POST /schedules/preview.
    locked_rooms: optional JSON string mapping activity_id → room_id.
    time_only_activity_ids: optional JSON array of activity_id strings that need time only (no room).
    standing_activity_ids: optional JSON array of activity_id strings that are standing (no room, no time).
    Admin only. Returns 202 Accepted immediately.
    """
    if not file and not file_token:
        raise HTTPException(status_code=400, detail="Either file or file_token is required")

    locked_rooms_dict: dict[str, str] = {}
    if locked_rooms:
        try:
            locked_rooms_dict = json.loads(locked_rooms)
        except (json.JSONDecodeError, ValueError):
            raise HTTPException(status_code=400, detail="locked_rooms must be valid JSON")

    time_only_ids_set: set[str] = set()
    if time_only_activity_ids:
        try:
            time_only_ids_set = set(json.loads(time_only_activity_ids))
        except (json.JSONDecodeError, ValueError):
            raise HTTPException(status_code=400, detail="time_only_activity_ids must be valid JSON")

    standing_ids_set: set[str] = set()
    if standing_activity_ids:
        try:
            standing_ids_set = set(json.loads(standing_activity_ids))
        except (json.JSONDecodeError, ValueError):
            raise HTTPException(status_code=400, detail="standing_activity_ids must be valid JSON")

    schedule_id, file_path = await schedule_service.create_schedule(
        name=name,
        objective=objective,
        department=department,
        file=file,
        file_token=file_token,
        created_by_id=current_user.id,
        db=db,
    )

    background_tasks.add_task(
        run_solver_task, schedule_id, file_path, department,
        locked_rooms_dict, current_user.id, time_only_ids_set, standing_ids_set,
        objective,
    )

    return {"message": "Schedule created and solver is processing", "schedule_id": schedule_id}


@router.post("/auto-map", status_code=200)
async def auto_map(
    file_token: str = Form(...),
    current_user=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    """
    Automatically map activities to Time Only, Standing, and Lock Room
    based on reference CSV files in backend/data/.
    Returns { time_only_ids, standing_ids, locked_rooms }.
    """
    from pathlib import Path
    from app.config import settings

    filepath = Path(settings.upload_dir) / "schedules" / file_token
    if not filepath.exists():
        raise HTTPException(status_code=400, detail="Invalid or expired file token")

    # Fetch user's rooms from DB for room matching
    where = {"createdById": current_user.id}
    db_rooms = await db.room.find_many(
        where=where,
        include={"building": True},
        order=[{"roomNo": "asc"}],
    )
    rooms_list = [
        {"building": r.building.code, "room_no": r.roomNo, "capacity": r.capacity}
        for r in db_rooms
    ]

    # Parse activities from the uploaded file
    from app.solver.runner import parse_preview
    try:
        activities = await parse_preview(str(filepath))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    result = auto_map_activities(activities, rooms_list)
    return result


@router.patch("/{schedule_id}/publish", response_model=ScheduleResponse)
async def toggle_publish(
    schedule_id: str,
    _=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    s = await schedule_service.toggle_publish(schedule_id, db)
    return _to_schedule_response(s)


@router.delete("/{schedule_id}", response_model=MessageResponse)
async def delete_schedule(
    schedule_id: str,
    _=Depends(get_current_admin),
    db: Prisma = Depends(get_db),
):
    await schedule_service.delete_schedule(schedule_id, db)
    return MessageResponse(message="Schedule deleted successfully")
