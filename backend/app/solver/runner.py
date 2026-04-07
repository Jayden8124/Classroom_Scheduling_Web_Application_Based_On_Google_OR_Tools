"""
Solver runner — bridges the OR-Tools CP-SAT model with the FastAPI backend.

run_solver_task() is called as a background task after a schedule is created.
It runs the synchronous solver in a thread executor, then writes ScheduleEntry
records to the database and updates the Schedule status.
"""

import asyncio
import csv
import os
import tempfile
import threading
import time
from functools import partial
from pathlib import Path

import pandas as pd
from ortools.sat.python import cp_model
from prisma import Prisma
from prisma.enums import ScheduleResult, ScheduleStatus

from .config import AppConfig, ConfigSingleton
from .data_loader import DataLoader
from .model import TimetableModel
from .solver import TimetableSolver

# Fallback rooms CSV (used only when DB has no rooms)
ROOMS_CSV_FALLBACK = str(Path(__file__).parent.parent.parent / "data" / "Room.csv")

# Serialise concurrent solver runs — CP-SAT uses global SIGINT handling
_solver_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Config factory (no singleton, no interactive input)
# ---------------------------------------------------------------------------


def _make_config(
    courses_file_path: str,
    rooms_csv_path: str,
    time_only_activity_ids: set[str] | None = None,
) -> AppConfig:
    courses_path = Path(courses_file_path)
    return AppConfig(
        project_root=str(courses_path.parent),
        data_dir=str(courses_path.parent),
        courses_file=courses_path.name,
        rooms_file=rooms_csv_path,
        interactive_exclusions=False,
        time_only_activity_ids=time_only_activity_ids or set(),
        max_time_in_seconds=600.0,
        num_search_workers=10,
        log_search_progress=True,
    )


def _write_rooms_tmp_csv(rooms_dicts: list[dict]) -> str:
    """Write rooms from DB to a temp CSV in the format DataLoader expects."""
    f = tempfile.NamedTemporaryFile(
        mode="w", suffix=".csv", delete=False, encoding="utf-8-sig"
    )
    writer = csv.writer(f)
    writer.writerow(["ชื่ออาคาร", "อาคาร", "ห้อง", "จำนวนที่นั่ง"])
    for r in rooms_dicts:
        writer.writerow(
            [
                r.get("building_name", ""),
                r.get("building", ""),
                r.get("room_no", ""),
                r.get("capacity", 0),
            ]
        )
    f.close()
    return f.name


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _parse_room_id(room_id: str) -> tuple[str, str]:
    """Split 'SC08_323' → ('SC08', '323').  Handles 'SC04_601/3' → ('SC04', '601/3')."""
    idx = room_id.find("_")
    if idx == -1:
        return "", room_id
    return room_id[:idx], room_id[idx + 1 :]


def _parse_time_label(time_label: str) -> tuple[str, str]:
    """Split 'Wednesday 13:00-15:00' → ('Wednesday', '13:00-15:00')."""
    parts = time_label.strip().split(" ", 1)
    if len(parts) == 2:
        return parts[0], parts[1]
    return time_label, ""


def _normalize_special_room(
    building: str, room_no: str, day: str, time_str: str
) -> tuple[str, str]:
    """
    Normalize legacy placeholders such as 'Online' into the app's current
    special-room labels so they are excluded from room utilization and shown
    consistently in History.
    """
    building_text = str(building or "").strip()
    room_text = str(room_no or "").strip()
    placeholder_values = {"online", "timeonly", "time only", "unassigned", "-"}

    if room_text.lower() == "standing":
        return "", "Standing"
    if building_text.lower() == "standing":
        return "", "Standing"
    if room_text.lower() == "unscheduled":
        return "", "Unscheduled"
    if building_text.lower() == "unscheduled":
        return "", "Unscheduled"

    is_placeholder = (
        not building_text
        and not room_text
        or building_text.lower() in placeholder_values
        or room_text.lower() in placeholder_values
    )
    if not is_placeholder:
        return building_text, room_text

    if str(day or "").strip() or str(time_str or "").strip():
        return "", "Time Only"
    return "", "Standing"


def _pick_text(source: dict, candidates: list[str]) -> str | None:
    """Return the first non-empty text value for the given candidate keys."""
    for key in candidates:
        raw = source.get(key)
        if raw is None:
            continue
        value = str(raw).strip()
        if value and value.lower() != "nan":
            return value
    return None


def _safe_int(raw) -> int | None:
    """Convert a raw value to int, returning None on failure."""
    if raw is None:
        return None
    try:
        return int(str(raw).strip())
    except (ValueError, TypeError):
        return None


def _lps_str(course: dict) -> str:
    l_h = course.get("l_hours", 0) or 0
    p_h = course.get("p_hours", 0) or 0
    s_h = course.get("s_hours", 0) or 0
    return f"{l_h}-{p_h}-{s_h}"


# ---------------------------------------------------------------------------
# Internal split for long components (invisible to user)
# ---------------------------------------------------------------------------

# Maximum hours per single class session (accounts for lunch break)
_MAX_HOURS_PER_SESSION = 3
# Maximum number of split parts (covers up to 9h = 3×3h)
_MAX_SPLIT_PARTS = 3


def _split_long_components(
    courses: list[dict],
    slot_minutes: int = 30,
    locked_rooms: dict[str, str] | None = None,
) -> dict[str, str]:
    """Split components longer than _MAX_HOURS_PER_SESSION into sub-components.

    Modifies courses in-place.  Returns an updated locked_rooms dict where
    locks on the original activity are propagated to all sub-components.
    """
    max_slots = int((_MAX_HOURS_PER_SESSION * 60) / slot_minutes)
    updated_locks = dict(locked_rooms) if locked_rooms else {}
    split_count = 0

    for course in courses:
        new_components: list[dict] = []
        for comp in course.get("components", []):
            total_slots = comp.get("duration_slots", 1)
            if total_slots <= max_slots:
                new_components.append(comp)
                continue

            num_parts = -(-total_slots // max_slots)  # ceil division

            # Extreme hours (thesis/projects) — leave as-is
            if num_parts > _MAX_SPLIT_PARTS:
                new_components.append(comp)
                continue

            # Split into N even parts
            base_size = total_slots // num_parts
            remainder = total_slots % num_parts
            split_group = comp["id"]  # e.g. "uid_L"
            original_lock = updated_locks.pop(comp["id"], None)

            for i in range(num_parts):
                part_slots = base_size + (1 if i < remainder else 0)
                part_hours = (part_slots * slot_minutes) / 60
                part_id = f"{comp['id']}_{i+1}"
                new_components.append(
                    {
                        "id": part_id,
                        "type": comp.get("type"),
                        "hours": part_hours,
                        "duration_slots": part_slots,
                        "split_group": split_group,
                    }
                )
                # Propagate room lock to all sub-components
                if original_lock:
                    updated_locks[part_id] = original_lock

            split_count += 1

        course["components"] = new_components

    if split_count:
        total_comps = sum(len(c.get("components", [])) for c in courses)
        print(
            f"[Solver] Split {split_count} long components → {total_comps} total components"
        )

    return updated_locks


# ---------------------------------------------------------------------------
# Teacher overload handler
# ---------------------------------------------------------------------------


def _handle_teacher_overload(
    courses: list[dict],
    num_weekly_slots: int,
    time_only_ids: set[str] | None = None,
) -> list[dict]:
    """Detect teachers and student cohorts whose total slots exceed weekly
    capacity and drop lowest-priority activities until they fit.

    Priority (keep first):
      1. Higher enrollment
      2. Non-time-only over time-only
      3. Fewer total hours (smaller courses are easier to place)

    Modifies *courses* in-place (removes excess components).
    Returns a list of "unscheduled" entry dicts for the dropped activities.
    """
    to_ids = time_only_ids or set()
    dropped_comp_ids: set[str] = set()
    unscheduled_entries: list[dict] = []

    _ELECTIVE = "เลือก"

    def _keep_priority(course, comp):
        enrollment = 0
        try:
            enrollment = int(str(course.get("ลง", 0)).strip())
        except (ValueError, TypeError):
            pass
        is_to = 1 if comp["id"] in to_ids else 0
        return (-is_to, enrollment, -comp.get("duration_slots", 0))

    def _drop_excess(label: str, items: list[tuple[dict, dict]], capacity: int):
        """Drop lowest-priority items until total slots ≤ capacity."""
        total = sum(comp.get("duration_slots", 0) for _, comp in items)
        if total <= capacity:
            return

        sorted_items = sorted(items, key=lambda p: _keep_priority(*p), reverse=True)
        kept_slots = 0
        dropped_count = 0
        for course, comp in sorted_items:
            slots = comp.get("duration_slots", 0)
            if comp["id"] in dropped_comp_ids:
                continue  # already dropped by a previous group
            if kept_slots + slots <= capacity:
                kept_slots += slots
            else:
                dropped_comp_ids.add(comp["id"])
                teachers_str = ", ".join(course.get("teacher_list", []))
                unscheduled_entries.append(
                    {
                        "course_id": course["id"],
                        "activity_id": comp["id"],
                        "subject_eng": str(course.get("ชื่อวิชาภาษาอังกฤษ", "")).strip(),
                        "teacher": teachers_str,
                        "department": _pick_text(course, ["ภาควิชา", "Department"])
                        or "",
                        "section": course.get("กลุ่มเรียน", ""),
                        "type": comp.get("type", "L"),
                        "duration_slots": slots,
                        "reason": label,
                        "program": _pick_text(
                            course, ["หลักสูตร", "Program", "program", "สาขา"]
                        ),
                        "year": str(course.get("ชั้นปี", "")).strip() or None,
                        "credit": _safe_int(course.get("หน่วยกิต")),
                        "lps": _lps_str(course),
                        "subject_group": str(course.get("กลุ่มวิชา", "")).strip() or None,
                        "pair_group": str(course.get("กลุ่มจับคู่", "")).strip() or None,
                    }
                )
                dropped_count += 1

        print(
            f"[Solver] Overload: {label} "
            f"({total} slots, capacity {capacity}, "
            f"dropped {dropped_count} activities)"
        )

    # ── 1. Teacher overload ──────────────────────────────────────────────
    teacher_comps: dict[str, list[tuple[dict, dict]]] = {}
    for course in courses:
        for t in course.get("teacher_list", []):
            for comp in course.get("components", []):
                teacher_comps.setdefault(t, []).append((course, comp))

    for teacher, items in teacher_comps.items():
        _drop_excess(f"Teacher: {teacher}", items, num_weekly_slots)

    # ── 2. Student cohort overload ───────────────────────────────────────
    # Required courses for the same (year, program) must not overlap.
    # A student takes only ONE section per course, so we count each
    # course code once (one L slot + one P slot) for the per-student load.
    #
    # cohort key → { course_code → max slots for one section (L + P) }
    cohort_per_student: dict[tuple[str, str], dict[str, int]] = {}
    cohort_comps: dict[tuple[str, str], list[tuple[dict, dict]]] = {}

    for course in courses:
        year = str(course.get("ชั้นปี", "")).strip()
        program = str(course.get("หลักสูตร", "")).strip()
        subject_group = str(course.get("กลุ่มวิชา", "")).strip()
        code = str(course.get("รหัสวิชา", "")).strip()
        if not year or not program or subject_group == _ELECTIVE:
            continue
        key = (year, program)
        for comp in course.get("components", []):
            if comp["id"] not in dropped_comp_ids:
                cohort_comps.setdefault(key, []).append((course, comp))

        # Track per-student load: one section per (code, type)
        per_student = cohort_per_student.setdefault(key, {})
        for comp in course.get("components", []):
            if comp["id"] in dropped_comp_ids:
                continue
            comp_type = comp.get("type", "L")
            load_key = f"{code}_{comp_type}"
            slots = comp.get("duration_slots", 0)
            # Take the max duration for any single section of this (code, type)
            per_student[load_key] = max(per_student.get(load_key, 0), slots)

    for (year, program), items in cohort_comps.items():
        per_student = cohort_per_student.get((year, program), {})
        student_load = sum(per_student.values())
        if student_load > num_weekly_slots:
            _drop_excess(f"Cohort Y{year} {program[:40]}", items, num_weekly_slots)
        # else: no overload for this cohort (per-student load fits)

    # ── 3. Remove dropped components from courses ────────────────────────
    if dropped_comp_ids:
        for course in courses:
            course["components"] = [
                c
                for c in course.get("components", [])
                if c["id"] not in dropped_comp_ids
            ]
        courses[:] = [c for c in courses if c.get("components")]
        print(
            f"[Solver] Removed {len(dropped_comp_ids)} unschedulable activities "
            f"({len(courses)} courses remaining)"
        )

    return unscheduled_entries


# ---------------------------------------------------------------------------
# Preview parser (runs in thread executor)
# ---------------------------------------------------------------------------

_REQUIRED_COURSE_COLS = {
    "ภาควิชา",
    "หลักสูตร",
    "ชั้นปี",
    "กลุ่มวิชา",
    "รหัสวิชา",
    "ชื่อวิชาภาษาอังกฤษ",
    "หน่วยกิต",
    "L-P-S",
    "ประเภท",
    "กลุ่มเรียน",
    "กลุ่มจับคู่",
    "อาจารย์ผู้สอน",
    "ลง",
}


def _validate_course_columns(courses_file_path: str) -> None:
    """Raise ValueError if required columns are missing from the uploaded courses file."""
    ext = Path(courses_file_path).suffix.lower()
    try:
        if ext == ".xlsx":
            df_check = pd.read_excel(courses_file_path, dtype=str, nrows=0)
        else:
            try:
                df_check = pd.read_csv(
                    courses_file_path, dtype=str, nrows=0, encoding="utf-8-sig"
                )
            except UnicodeDecodeError:
                df_check = pd.read_csv(
                    courses_file_path, dtype=str, nrows=0, encoding="tis-620"
                )
    except Exception as exc:
        raise ValueError(f"Cannot read file: {exc}") from exc

    missing = _REQUIRED_COURSE_COLS - set(df_check.columns)
    if missing:
        raise ValueError(f"Missing required columns: {', '.join(sorted(missing))}")


def _parse_preview_blocking(courses_file_path: str) -> list[dict]:
    """Synchronously parse a courses file and return a flat list of activity dicts."""
    _validate_course_columns(courses_file_path)

    tmp = tempfile.NamedTemporaryFile(
        mode="w", suffix=".csv", delete=False, encoding="utf-8-sig"
    )
    writer = csv.writer(tmp)
    writer.writerow(["ชื่ออาคาร", "อาคาร", "ห้อง", "จำนวนที่นั่ง"])
    writer.writerow(["Dummy", "XX", "000", "0"])
    tmp.close()

    config = _make_config(courses_file_path, tmp.name)
    try:
        data = DataLoader(config=config).load_data()
    finally:
        os.unlink(tmp.name)

    # "ลง" is the enrollment column used by the constraints module
    enrollment_cols = [
        "ลง",
        "จำนวนนักศึกษา",
        "จำนวน นศ.",
        "จำนวน นศ",
        "Enrollment",
        "Students",
        "จำนวน",
    ]

    activities: list[dict] = []
    for course in data.get("courses", []):
        teachers = course.get("teacher_list", [])
        teacher_str = ", ".join(teachers) if teachers else ""

        enrollment = 0
        for col in enrollment_cols:
            val = course.get(col)
            if val is not None:
                try:
                    enrollment = int(str(val).strip())
                    break
                except (ValueError, TypeError):
                    pass

        l_h = course.get("l_hours", 0) or 0
        p_h = course.get("p_hours", 0) or 0
        s_h = course.get("s_hours", 0) or 0
        lps = f"{l_h}-{p_h}-{s_h}"

        # Total credit from หน่วยกิต column (not L+P+S sum)
        raw_credit = course.get("หน่วยกิต", 0)
        try:
            credit = int(str(raw_credit).strip()) if raw_credit else 0
        except (ValueError, TypeError):
            credit = 0

        pair_group = str(course.get("กลุ่มจับคู่", "")).strip()
        department = _pick_text(course, ["ภาควิชา", "Department", "department"])
        program = _pick_text(course, ["หลักสูตร", "Program", "program", "สาขา"])

        canonical_id = course.get("canonical_id", course["id"])
        subject_group = str(course.get("กลุ่มวิชา", "")).strip()

        for comp in course.get("components", []):
            activities.append(
                {
                    "activity_id": comp["id"],
                    "course_id": course["id"],
                    "canonical_id": canonical_id,
                    "subject_code": str(course.get("รหัสวิชา", "")).strip(),
                    "department": department,
                    "program": program,
                    "section": str(course.get("กลุ่มเรียน", "")).strip(),
                    "year": str(course.get("ชั้นปี", "")).strip(),
                    "name_eng": str(course.get("ชื่อวิชาภาษาอังกฤษ", "")).strip(),
                    "type": comp.get("type", "L"),
                    "lps": lps,
                    "credit": credit,
                    "subject_group": subject_group,
                    "enrollment": enrollment,
                    "pair_group": pair_group,
                    "teacher": teacher_str,
                }
            )

    return activities


async def parse_preview(courses_file_path: str) -> list[dict]:
    """Async wrapper: runs _parse_preview_blocking in a thread executor."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(None, _parse_preview_blocking, courses_file_path)


# ---------------------------------------------------------------------------
# Blocking solver (runs in thread executor)
# ---------------------------------------------------------------------------


def _run_solver_blocking(
    courses_file_path: str,
    rooms_csv_path: str,
    locked_rooms: dict[str, str] | None = None,
    time_only_activity_ids: set[str] | None = None,
    standing_activity_ids: set[str] | None = None,
    objective: str | None = None,
) -> tuple[
    list[dict],
    str,
    str,
    str,
    float,
    list[dict],
    str | None,
    dict[str, list[dict]],
    list[dict],
    float | None,
]:
    """
    Runs the CP-SAT solver synchronously.
    Returns (solution_rows, schedule_status, schedule_result,
             solver_status_label, solve_time_seconds, standing_entries, error_message,
             canonical_dupes, unscheduled_entries, gap_percentage)
    """
    standing_ids = standing_activity_ids or set()

    with _solver_lock:
        config = _make_config(courses_file_path, rooms_csv_path, time_only_activity_ids)
        try:
            data = DataLoader(config=config).load_data()

            # ── Build canonical cohort map ────────────────────────────
            # For shared courses (same canonical_id across programs),
            # track which (year, section, program) cohorts each canonical_id
            # belongs to.  Used by the cohort-clash constraint to ensure a
            # shared required course doesn't overlap with required courses
            # of ANY program it serves.
            canonical_cohorts: dict[str, list[dict]] = {}
            for course in data.get("courses", []):
                cid = course.get("canonical_id", course["id"])
                canonical_cohorts.setdefault(cid, []).append(
                    {
                        "year": str(course.get("ชั้นปี", "")).strip(),
                        "section": str(course.get("กลุ่มเรียน", "")).strip(),
                        "program": str(course.get("หลักสูตร", "")).strip(),
                        "subject_group": str(course.get("กลุ่มวิชา", "")).strip(),
                    }
                )
            data["canonical_cohorts"] = canonical_cohorts

            # ── Deduplicate courses by canonical_id ──────────────────────
            # Multiple CSV rows with the same subject_code + section represent
            # the same physical class (shared across year/program groups).
            # Keep only the first occurrence for solver processing.
            # Build a map so we can expand results back to all rows later.
            #
            # Enrollment merging heuristic:
            #   - All duplicate rows have the same enrollment → shared class (registrar
            #     recorded the same headcount for all programs) → use max (no double-count)
            #   - Rows have different enrollment → separate headcounts → use sum
            canonical_dupes: dict[str, list[dict]] = (
                {}
            )  # canonical_id → duplicate courses (excl. kept one)
            seen_canonical: set[str] = set()
            unique_courses: list[dict] = []
            for course in data.get("courses", []):
                cid = course.get("canonical_id", course["id"])
                if cid not in seen_canonical:
                    seen_canonical.add(cid)
                    unique_courses.append(course)
                else:
                    canonical_dupes.setdefault(cid, []).append(course)

            # Merge enrollment for deduplicated groups
            for cid, dupes in canonical_dupes.items():
                kept = next(c for c in unique_courses if c.get("canonical_id") == cid)
                all_rows = [kept] + dupes
                try:
                    enrollments = [
                        int(str(c.get("ลง", 0)).strip() or 0) for c in all_rows
                    ]
                    if len(set(enrollments)) == 1:
                        # Same number → shared class (registrar counted together) → max
                        merged = max(enrollments)
                    else:
                        # Different numbers → separate headcounts → sum
                        merged = sum(enrollments)
                    kept["ลง"] = str(merged)
                except (ValueError, TypeError):
                    pass

            dedup_count = len(data.get("courses", [])) - len(unique_courses)
            if dedup_count > 0:
                print(
                    f"[Solver] Deduplicated {dedup_count} duplicate course rows → "
                    f"{len(unique_courses)} unique courses for solver."
                )
            data["courses"] = unique_courses

            # Collect standing activity info before removing them from solver
            standing_entries: list[dict] = []
            if standing_ids:

                def _collect_standing(course_list):
                    for course in course_list:
                        for comp in course.get("components", []):
                            if comp["id"] in standing_ids:
                                teachers = course.get("teacher_list", [])
                                teacher_str = ", ".join(teachers) if teachers else ""
                                standing_entries.append(
                                    {
                                        "course_id": course["id"],
                                        "subject_eng": str(
                                            course.get("ชื่อวิชาภาษาอังกฤษ", "")
                                        ).strip(),
                                        "teacher": teacher_str,
                                        "department": _pick_text(
                                            course,
                                            ["ภาควิชา", "Department", "department"],
                                        )
                                        or "",
                                        "section": (
                                            int(str(course.get("กลุ่มเรียน", 1)).strip())
                                            if str(course.get("กลุ่มเรียน", ""))
                                            .strip()
                                            .isdigit()
                                            else 1
                                        ),
                                        "type": comp.get("type", "L"),
                                        "program": _pick_text(
                                            course,
                                            ["หลักสูตร", "Program", "program", "สาขา"],
                                        ),
                                        "year": str(course.get("ชั้นปี", "")).strip()
                                        or None,
                                        "credit": _safe_int(course.get("หน่วยกิต")),
                                        "lps": _lps_str(course),
                                        "subject_group": str(
                                            course.get("กลุ่มวิชา", "")
                                        ).strip()
                                        or None,
                                        "pair_group": str(
                                            course.get("กลุ่มจับคู่", "")
                                        ).strip()
                                        or None,
                                    }
                                )

                # Collect from deduplicated courses
                _collect_standing(data["courses"])
                # Also collect from canonical duplicates (same class, different year)
                for dup_courses in canonical_dupes.values():
                    _collect_standing(dup_courses)

                # Remove standing activities from solver processing
                for course in data["courses"]:
                    course["components"] = [
                        c
                        for c in course.get("components", [])
                        if c["id"] not in standing_ids
                    ]
                data["courses"] = [c for c in data["courses"] if c.get("components")]
                print(
                    f"[Solver] {len(standing_ids)} standing activities removed from solver. "
                    f"{len(data['courses'])} courses remaining."
                )

            if not data["courses"] or not data["rooms"]:
                return (
                    [],
                    "FAILED",
                    "UNKNOWN",
                    "UNKNOWN",
                    0.0,
                    standing_entries,
                    "No courses or rooms available",
                    canonical_dupes,
                    [],
                    None,
                )

            # ── Split long components (>3h) into sub-sessions ─────────
            # This happens AFTER standing removal so standing courses
            # are never split. The user never sees the split — it is
            # purely internal to the solver.
            slot_minutes = data.get("time_config", {}).get("slot_minutes", 30)
            locked_rooms = _split_long_components(
                data["courses"],
                slot_minutes,
                locked_rooms,
            )

            # ── Handle teacher overload ───────────────────────────────
            # If a teacher's total slots exceed the weekly capacity,
            # drop the lowest-priority activities and report them as
            # unscheduled warnings.
            num_weekly_slots = len(data.get("time_slots", []))
            unscheduled_entries = _handle_teacher_overload(
                data["courses"],
                num_weekly_slots,
                time_only_activity_ids,
            )

            # ── Main Solve: Hard + Soft + Objective ─────────────────────
            # No assumptions → multi-thread (8 workers) → fast.
            TOTAL_WALL_BUDGET = config.max_time_in_seconds
            wall_start = time.time()
            total_solve_time = 0.0

            tm = TimetableModel(data, config=config, objective=objective)
            model, all_vars = tm.build_model(
                locked_rooms=locked_rooms,
                include_soft=True,
                use_assumptions=False,
            )
            if locked_rooms:
                for act_id, room_id in locked_rooms.items():
                    for c_data in all_vars.values():
                        if act_id in c_data["activities"]:
                            act_vars = c_data["activities"][act_id]
                            if (
                                act_vars.get("needs_room", True)
                                and room_id in act_vars["rooms"]
                            ):
                                model.Add(act_vars["rooms"][room_id]["is_present"] == 1)
                            break

            elapsed = time.time() - wall_start
            remaining = TOTAL_WALL_BUDGET - elapsed
            config.max_time_in_seconds = remaining
            print(
                f"[Solver] Main solve — {remaining:.0f}s budget, "
                f"{config.num_search_workers} threads"
            )

            solver_obj = TimetableSolver(model, all_vars, data, config=config)
            solver_obj.solve()
            total_solve_time += solver_obj.solver.WallTime()

            status_code = solver_obj.last_status
            status_map = {
                cp_model.OPTIMAL: "OPTIMAL",
                cp_model.FEASIBLE: "FEASIBLE",
                cp_model.INFEASIBLE: "INFEASIBLE",
                cp_model.MODEL_INVALID: "MODEL_INVALID",
                cp_model.UNKNOWN: "UNKNOWN",
            }
            solver_status_label = status_map.get(status_code, "UNKNOWN")

            # ── FEASIBLE / OPTIMAL → return in-memory solution rows ──────
            if status_code in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                # Compute optimality gap percentage
                obj_val = solver_obj.solver.ObjectiveValue()
                best_bound = solver_obj.solver.BestObjectiveBound()
                gap_pct = None
                if obj_val != 0:
                    gap_pct = round(abs(obj_val - best_bound) / abs(obj_val) * 100, 2)
                elif status_code == cp_model.OPTIMAL:
                    gap_pct = 0.0
                return (
                    solver_obj.last_solution_rows,
                    "COMPLETE",
                    "FEASIBLE",
                    solver_status_label,
                    total_solve_time,
                    standing_entries,
                    None,
                    canonical_dupes,
                    unscheduled_entries,
                    gap_pct,
                )

            # ── INFEASIBLE → Diagnostic Phase (find WHY) ──────────────
            if status_code == cp_model.INFEASIBLE:
                diag_budget = 300.0

                print(
                    f"\n[Solver] Diagnostic Phase — identifying cause ({diag_budget:.0f}s, single-thread)..."
                )
                config.max_time_in_seconds = diag_budget

                tm_diag = TimetableModel(data, config=config, objective=objective)
                model_diag, _ = tm_diag.build_model(
                    locked_rooms=locked_rooms,
                    include_soft=False,
                    use_assumptions=True,
                )

                solver_diag = TimetableSolver(model_diag, _, data, config=config)
                solver_diag.solve()
                total_solve_time += solver_diag.solver.WallTime()

                if solver_diag.last_status == cp_model.INFEASIBLE:
                    core = solver_diag.solver.SufficientAssumptionsForInfeasibility()
                    if core:
                        details = data.get("assumption_details", {})
                        print(f"[Solver] Unsat Core ({len(core)} assumptions):")
                        for lit in core:
                            var_idx = lit if lit >= 0 else -(lit + 1)
                            try:
                                var_name = (
                                    model_diag.Proto().variables[var_idx].name or ""
                                )
                            except (IndexError, AttributeError):
                                var_name = ""
                            info = details.get(var_name, {})
                            if info:
                                print(
                                    f"  {info.get('type','?')}: {', '.join(str(v) for k, v in info.items() if k != 'type')}"
                                )

                return (
                    [],
                    "COMPLETE",
                    "INFEASIBLE",
                    solver_status_label,
                    total_solve_time,
                    standing_entries,
                    None,
                    canonical_dupes,
                    unscheduled_entries,
                    None,
                )

            # ── UNKNOWN → timeout ─────────────────────────────────────
            return (
                [],
                "FAILED",
                "UNKNOWN",
                solver_status_label,
                total_solve_time,
                standing_entries,
                None,
                canonical_dupes,
                unscheduled_entries,
                None,
            )

        except Exception as exc:
            import traceback

            tb = traceback.format_exc()
            print(f"[Solver] ERROR: {exc}\n{tb}")
            error_msg = f"{exc.__class__.__name__}: {exc}"
            return [], "FAILED", "UNKNOWN", "ERROR", 0.0, [], error_msg, {}, [], None


# ---------------------------------------------------------------------------
# Async task (called from FastAPI background tasks)
# ---------------------------------------------------------------------------


async def run_solver_task(
    schedule_id: str,
    courses_file_path: str,
    department: str | None,
    locked_rooms: dict[str, str] | None = None,
    created_by_id: str | None = None,
    time_only_activity_ids: set[str] | None = None,
    standing_activity_ids: set[str] | None = None,
    objective: str | None = None,
) -> None:
    """
    Background task: runs solver in a thread, then saves results to DB.
    Creates its own Prisma connection (background tasks don't share the request DB).
    Rooms are filtered to those owned by created_by_id (the admin who created the schedule).
    """
    from datetime import datetime, timezone

    db = Prisma()
    await db.connect()
    rooms_tmp: str | None = None
    try:
        # Mark solver start time
        started_at = datetime.now(timezone.utc)
        await db.schedule.update(
            where={"id": schedule_id},
            data={"startedAt": started_at},
        )

        # Fetch rooms belonging to the schedule creator; fall back to bundled CSV if none
        where = {"createdById": created_by_id} if created_by_id else {}
        db_rooms = await db.room.find_many(
            where=where,
            include={"building": True},
            order=[{"roomNo": "asc"}],
        )
        if not db_rooms:
            print(
                f"[Solver] No rooms found in database for user {created_by_id}. Failing schedule."
            )
            await db.schedule.update(
                where={"id": schedule_id},
                data={
                    "status": ScheduleStatus.FAILED,
                    "solverStatus": "NO_ROOMS",
                    "completedAt": datetime.now(timezone.utc),
                },
            )
            return

        rooms_tmp = _write_rooms_tmp_csv(
            [
                {
                    "building_name": r.building.name,
                    "building": r.building.code,
                    "room_no": r.roomNo,
                    "capacity": r.capacity,
                }
                for r in db_rooms
            ]
        )
        rooms_csv = rooms_tmp
        print(f"")
        print(f"========================================")
        print(f"[Solver] DB ROOMS: {len(db_rooms)} rooms for user {created_by_id}")
        print(f"[Solver] Temp CSV: {rooms_csv}")
        print(f"========================================")

        loop = asyncio.get_event_loop()
        fn = partial(
            _run_solver_blocking,
            courses_file_path,
            rooms_csv,
            locked_rooms,
            time_only_activity_ids,
            standing_activity_ids,
            objective,
        )
        (
            solution_rows,
            status_str,
            result_str,
            solver_status_label,
            solve_time,
            standing_entries,
            error_message,
            canonical_dupes,
            unscheduled_entries,
            gap_pct,
        ) = await loop.run_in_executor(None, fn)

        completed_at = datetime.now(timezone.utc)

        # Build ScheduleEntry dicts from in-memory solution rows
        entries: list[dict] = []
        for row in solution_rows or []:
            course_id = str(row.get("Course_ID", "")).strip()
            parts = course_id.split("_")
            section = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 1

            room_id = str(row.get("Room_ID", "Unassigned")).strip()
            if room_id == "TimeOnly":
                building, room_no = "", "Time Only"
            else:
                building, room_no = _parse_room_id(room_id)

            time_label = str(row.get("Time_Label", "")).strip()
            day, time_str = _parse_time_label(time_label)
            building, room_no = _normalize_special_room(
                building, room_no, day, time_str
            )

            subject_eng = str(row.get("Course_Name", "")).strip()
            teacher = str(row.get("Teacher", "")).strip()
            activity_type = str(row.get("Activity_Type", "")).strip()
            csv_dept = str(row.get("Department", "")).strip()

            raw_credit = str(row.get("Credit", "")).strip()
            credit = _safe_int(raw_credit)

            entries.append(
                {
                    "scheduleId": schedule_id,
                    "courseId": course_id,
                    "section": section,
                    "type": activity_type,
                    "subjectNameEng": subject_eng,
                    "teacherName": teacher,
                    "department": csv_dept or department or "",
                    "program": str(row.get("Program", "")).strip() or None,
                    "year": str(row.get("Year", "")).strip() or None,
                    "credit": credit,
                    "lps": str(row.get("L-P-S", "")).strip() or None,
                    "subjectGroup": str(row.get("Subject_Group", "")).strip() or None,
                    "pairGroup": str(row.get("Pair_Group", "")).strip() or None,
                    "day": day,
                    "time": time_str,
                    "building": building,
                    "room": room_no,
                }
            )

        # ── Expand deduplicated entries ─────────────────────────────
        # Courses that share the same canonical_id (e.g., same subject
        # offered to Year 3 & Year 4) were solved once. Create copies
        # for each duplicate so they all appear in the output with the
        # same day/time/room.
        if canonical_dupes and entries:
            expanded: list[dict] = []
            for entry in entries:
                cid_parts = entry["courseId"].split("_Y")
                canonical_id = (
                    cid_parts[0] if len(cid_parts) >= 2 else entry["courseId"]
                )
                dupes = canonical_dupes.get(canonical_id, [])
                for dup_course in dupes:
                    dup_id = dup_course["id"]
                    dup_parts = dup_id.split("_")
                    dup_section = (
                        int(dup_parts[1])
                        if len(dup_parts) >= 2 and dup_parts[1].isdigit()
                        else entry["section"]
                    )
                    dup_dept = (
                        _pick_text(dup_course, ["ภาควิชา", "Department", "department"])
                        or entry["department"]
                    )
                    dup_name = (
                        str(dup_course.get("ชื่อวิชาภาษาอังกฤษ", "")).strip()
                        or entry["subjectNameEng"]
                    )
                    dup_teachers = dup_course.get("teacher_list", [])
                    dup_teacher = (
                        ", ".join(dup_teachers)
                        if dup_teachers
                        else entry["teacherName"]
                    )
                    expanded.append(
                        {
                            **entry,
                            "courseId": dup_id,
                            "section": dup_section,
                            "subjectNameEng": dup_name,
                            "teacherName": dup_teacher,
                            "department": dup_dept,
                            "program": _pick_text(
                                dup_course, ["หลักสูตร", "Program", "program", "สาขา"]
                            )
                            or entry.get("program"),
                            "year": str(dup_course.get("ชั้นปี", "")).strip()
                            or entry.get("year"),
                            "credit": _safe_int(dup_course.get("หน่วยกิต"))
                            or entry.get("credit"),
                            "lps": _lps_str(dup_course) or entry.get("lps"),
                            "subjectGroup": str(dup_course.get("กลุ่มวิชา", "")).strip()
                            or entry.get("subjectGroup"),
                            "pairGroup": str(dup_course.get("กลุ่มจับคู่", "")).strip()
                            or entry.get("pairGroup"),
                        }
                    )
            if expanded:
                entries.extend(expanded)
                print(
                    f"[Solver] Expanded {len(expanded)} duplicate entries from {len(canonical_dupes)} canonical groups."
                )

        # Add standing entries (no room, no time — appear in final output)
        for se in standing_entries:
            entries.append(
                {
                    "scheduleId": schedule_id,
                    "courseId": se["course_id"],
                    "section": se["section"],
                    "type": se["type"],
                    "subjectNameEng": se["subject_eng"],
                    "teacherName": se["teacher"],
                    "department": se["department"] or department or "",
                    "program": se.get("program"),
                    "year": se.get("year"),
                    "credit": se.get("credit"),
                    "lps": se.get("lps"),
                    "subjectGroup": se.get("subject_group"),
                    "pairGroup": se.get("pair_group"),
                    "day": "",
                    "time": "",
                    "building": "",
                    "room": "Standing",
                }
            )

        # Add unscheduled entries (teacher overload — warn admin)
        for ue in unscheduled_entries:
            section_raw = str(ue.get("section", "1")).strip()
            section_val = int(section_raw) if section_raw.isdigit() else 1
            entries.append(
                {
                    "scheduleId": schedule_id,
                    "courseId": ue["course_id"],
                    "section": section_val,
                    "type": ue["type"],
                    "subjectNameEng": ue["subject_eng"],
                    "teacherName": ue["teacher"],
                    "department": ue["department"] or department or "",
                    "program": ue.get("program"),
                    "year": ue.get("year"),
                    "credit": ue.get("credit"),
                    "lps": ue.get("lps"),
                    "subjectGroup": ue.get("subject_group"),
                    "pairGroup": ue.get("pair_group"),
                    "day": "",
                    "time": "",
                    "building": "",
                    "room": "Unscheduled",
                }
            )

        # Update schedule status/result + timing
        update_data: dict = {
            "status": ScheduleStatus[status_str],
            "result": ScheduleResult[result_str],
            "solverStatus": solver_status_label,
            "completedAt": completed_at,
            "solveTimeSeconds": solve_time,
            "gapPercentage": gap_pct,
        }
        if error_message:
            update_data["errorMessage"] = error_message[:2000]  # truncate long messages
        await db.schedule.update(
            where={"id": schedule_id},
            data=update_data,
        )

        # Bulk-insert entries
        if entries:
            await db.scheduleentry.create_many(data=entries)

        print(
            f"[Solver] schedule={schedule_id} status={status_str} result={result_str} "
            f"solver={solver_status_label} time={solve_time:.1f}s entries={len(entries)}"
        )

    except Exception as exc:
        import traceback

        tb = traceback.format_exc()
        print(f"[Solver] Task error for schedule {schedule_id}: {exc}\n{tb}")
        error_msg = f"{exc.__class__.__name__}: {exc}"
        try:
            await db.schedule.update(
                where={"id": schedule_id},
                data={
                    "status": ScheduleStatus.FAILED,
                    "solverStatus": "ERROR",
                    "errorMessage": error_msg[:2000],
                    "completedAt": datetime.now(timezone.utc),
                },
            )
        except Exception:
            pass
    finally:
        if rooms_tmp:
            try:
                os.unlink(rooms_tmp)
            except Exception:
                pass
        try:
            Path(courses_file_path).unlink(missing_ok=True)
        except Exception:
            pass
        await db.disconnect()
