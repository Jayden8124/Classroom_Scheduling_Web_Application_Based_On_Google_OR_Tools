from datetime import datetime

from pydantic import BaseModel


class CourseActivityPreview(BaseModel):
    activity_id: str
    course_id: str
    canonical_id: str  # Groups rows that are the same physical class (subject_code + section)
    subject_code: str
    department: str | None = None
    program: str | None = None
    section: str
    year: str
    name_eng: str
    type: str  # "L" or "P"
    lps: str  # e.g. "3-0-6"
    credit: int  # total credits (L+P+S)
    subject_group: str | None = None
    enrollment: int
    pair_group: str  # กลุ่มจับคู่
    teacher: str


class SchedulePreviewResponse(BaseModel):
    file_token: str
    activities: list[CourseActivityPreview]


class ScheduleEntryResponse(BaseModel):
    id: str
    course_id: str
    section: int
    year: str | None = None
    type: str
    credit: int | None = None
    lps: str | None = None
    subject_group: str | None = None
    pair_group: str | None = None
    subject_name_eng: str
    teacher_name: str
    department: str
    program: str | None = None
    day: str
    time: str
    building: str
    room: str

    model_config = {"from_attributes": True}


class ScheduleResponse(BaseModel):
    id: str
    name: str
    status: str
    result: str
    solver_status: str | None = None
    objective: str | None
    department: str | None = None
    published: bool = False
    started_at: datetime | None = None
    completed_at: datetime | None = None
    solve_time_seconds: float | None = None
    gap_percentage: float | None = None
    error_message: str | None = None
    created_at: datetime
    created_by_id: str | None = None
    created_by_name: str | None = None

    model_config = {"from_attributes": True}


class ScheduleDetailResponse(ScheduleResponse):
    entries: list[ScheduleEntryResponse] = []
