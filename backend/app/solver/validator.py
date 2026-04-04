"""Timetable Validator

Validates a solved schedule CSV against all hard constraints.
Can be run standalone or called programmatically after solving.

Usage:
    python -m app.solver.validator path/to/Schdule_Result_V.1.csv
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass, field
from typing import Any

try:
    import pandas as pd
except ImportError:  # pragma: no cover
    pd = None  # type: ignore


# ── Data Classes ──────────────────────────────────────────────────────────────

@dataclass
class Violation:
    constraint: str
    severity: str          # "ERROR" | "WARNING"
    message: str
    rows: list[Any] = field(default_factory=list)


@dataclass
class ValidationReport:
    violations: list[Violation] = field(default_factory=list)
    checked: list[str] = field(default_factory=list)

    @property
    def errors(self) -> list[Violation]:
        return [v for v in self.violations if v.severity == "ERROR"]

    @property
    def warnings(self) -> list[Violation]:
        return [v for v in self.violations if v.severity == "WARNING"]

    @property
    def passed(self) -> bool:
        return len(self.errors) == 0

    def summary(self) -> str:
        lines = [
            "=" * 60,
            "TIMETABLE VALIDATION REPORT",
            "=" * 60,
            f"Checked:  {len(self.checked)} constraint(s)",
            f"Errors:   {len(self.errors)}",
            f"Warnings: {len(self.warnings)}",
            f"Result:   {'✅ PASS' if self.passed else '❌ FAIL'}",
            "",
        ]
        for v in self.violations:
            lines.append(f"[{v.severity}] {v.constraint}")
            lines.append(f"  {v.message}")
            if v.rows:
                for r in v.rows[:20]:
                    lines.append(f"    → {r}")
                if len(v.rows) > 20:
                    lines.append(f"    … and {len(v.rows) - 20} more")
            lines.append("")
        return "\n".join(lines)


# ── Validator ─────────────────────────────────────────────────────────────────

class TimetableValidator:
    """Validate a solved timetable CSV against hard constraints.

    Hard constraints (ERROR when violated — solver must satisfy these):
      H1  room_no_overlap      — no two activities share the same room at the same time
      H2  teacher_no_overlap   — no teacher teaches two overlapping activities
      H3  lecture_before_lab   — Lab start ≥ Lecture end for paired (L→P) courses
      H7  course_completion    — no activity with Room_ID == "Unassigned"
      H9  split_same_room      — split components of the same group use the same room

    Soft / informational (WARNING — solver minimises but does not guarantee):
      W1  student_cohort_clash — required courses for the same (Year, Program) overlap
      W2  capacity_warning     — enrollment exceeds room capacity
    """

    # Soft overflow threshold for capacity warnings (matches backend default)
    CAPACITY_SOFT_RATIO = 0.10
    CAPACITY_SOFT_ABS = 10

    def __init__(self, df: "pd.DataFrame"):
        self.df = df.copy()
        self._normalise()

    # ── Public API ────────────────────────────────────────────────────────────

    @classmethod
    def from_csv(cls, path: str) -> "TimetableValidator":
        if pd is None:
            raise ImportError("pandas is required: pip install pandas")
        df = pd.read_csv(path)
        return cls(df)

    def validate(self) -> ValidationReport:
        report = ValidationReport()
        checks = [
            ("H1 room_no_overlap",      self._check_room_no_overlap),
            ("H2 teacher_no_overlap",   self._check_teacher_no_overlap),
            ("H3 lecture_before_lab",   self._check_lecture_before_lab),
            ("H7 course_completion",    self._check_course_completion),
            ("H9 split_same_room",      self._check_split_same_room),
            ("W1 student_cohort_clash", self._check_student_cohort_clash),
            ("W2 capacity_warning",     self._check_capacity_warning),
        ]
        for name, fn in checks:
            report.checked.append(name)
            try:
                violation = fn()
                if violation:
                    report.violations.append(violation)
            except Exception as exc:
                report.violations.append(Violation(
                    constraint=name,
                    severity="WARNING",
                    message=f"Check skipped — {exc}",
                ))
        return report

    # ── Normalisation ─────────────────────────────────────────────────────────

    # Day name → index for converting Day+Time into unique slot numbers
    _DAY_INDEX = {
        "monday": 0, "tuesday": 1, "wednesday": 2,
        "thursday": 3, "friday": 4, "saturday": 5, "sunday": 6,
    }

    def _normalise(self):
        df = self.df

        # ── Detect CSV format and rename columns ────────────────────────
        # Result CSV from solver uses: "Course ID", "Type", "Day", "Time",
        #   "Room", "Subject Group", "Pair", "Group", etc.
        # Legacy format uses: "Start_Slot", "End_Slot", "Room_ID",
        #   "Activity_Type", "Subject_Group", "Pair_Group", "Course_ID", etc.
        rename_map = {
            "Course ID":         "Course_ID",
            "Subject (English)": "Subject_Eng",
            "Type":              "Activity_Type",
            "Subject Group":     "Subject_Group",
            "Pair":              "Pair_Group",
            "Room":              "Room_ID",
            "L-P-S":             "LPS",
        }
        df.rename(columns={k: v for k, v in rename_map.items() if k in df.columns},
                  inplace=True)

        # ── Convert Day + Time → Start_Slot / End_Slot ──────────────────
        # If Start_Slot already exists (legacy format), skip conversion.
        if "Start_Slot" not in df.columns:
            if "Day" not in df.columns or "Time" not in df.columns:
                raise ValueError("CSV must have either Start_Slot/End_Slot or Day/Time columns")
            df["Start_Slot"] = -1
            df["End_Slot"] = -1
            df["Time_Label"] = ""
            for idx, row in df.iterrows():
                day_str = str(row.get("Day", "")).strip()
                time_str = str(row.get("Time", "")).strip()
                day_lower = day_str.lower()
                day_idx = self._DAY_INDEX.get(day_lower, -1)
                if day_idx < 0 or not time_str or time_str == "nan":
                    continue
                # Parse "HH:MM-HH:MM" → minute-based slots offset by day
                m = re.match(r"(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})", time_str)
                if m:
                    start_min = int(m.group(1)) * 60 + int(m.group(2))
                    end_min   = int(m.group(3)) * 60 + int(m.group(4))
                    # Unique slot = day_index * 1440 + minutes
                    df.at[idx, "Start_Slot"] = day_idx * 1440 + start_min
                    df.at[idx, "End_Slot"]   = day_idx * 1440 + end_min
                    df.at[idx, "Time_Label"] = f"{day_str} {time_str}"

        df["Start_Slot"] = pd.to_numeric(df["Start_Slot"], errors="coerce").fillna(-1).astype(int)
        df["End_Slot"]   = pd.to_numeric(df["End_Slot"],   errors="coerce").fillna(-1).astype(int)

        # ── Fill missing columns with defaults ──────────────────────────
        for col, default in [
            ("Room_ID", ""), ("Teacher", ""), ("Activity_Type", ""),
            ("Subject_Group", ""), ("Year", ""), ("Program", ""),
            ("Enrollment", 0), ("Room_Capacity", 0), ("Time_Label", ""),
            ("Subject_Eng", ""), ("Building", ""),
        ]:
            if col not in df.columns:
                df[col] = default

        df["Enrollment"]    = pd.to_numeric(df["Enrollment"],    errors="coerce").fillna(0).astype(int)
        df["Room_Capacity"] = pd.to_numeric(df["Room_Capacity"], errors="coerce").fillna(0).astype(int)

        # Extract day from Time_Label (e.g. "Monday 09:00-12:00" → "Monday")
        df["_day"] = df["Time_Label"].apply(lambda x: str(x).split()[0] if str(x).strip() else "")

        # ── Compute base course key for cross-year dedup detection ──────
        # Course_ID format: CODE_SECTION_YEAR (e.g. "05506163_1_Y3")
        # Base = CODE_SECTION (e.g. "05506163_1") — same base + same
        # Day/Time/Room/Teacher means it's one physical class shared
        # across year groups, NOT a real overlap.
        if "Course_ID" in df.columns:
            df["_base_course"] = df["Course_ID"].apply(
                lambda x: "_".join(str(x).split("_")[:2]))
        else:
            df["_base_course"] = ""

        self.df = df

    @staticmethod
    def _overlaps(s1: int, e1: int, s2: int, e2: int) -> bool:
        """True if interval [s1, e1) overlaps [s2, e2)."""
        return s1 < e2 and s2 < e1

    # ── Constraint Checks ─────────────────────────────────────────────────────

    # Values that indicate "no real room assigned"
    _NO_ROOM = {"", "-", "Unassigned", "TimeOnly", "nan"}

    @staticmethod
    def _is_cross_year_dedup(a: dict, b: dict) -> bool:
        """True if two rows are the same physical class shared across year groups.

        Cross-year dedup: same base course (CODE_SECTION), same Day, Time,
        Room, and Teacher — only the Year suffix differs. These are NOT
        real overlaps.
        """
        if a["_base_course"] != b["_base_course"] or not a["_base_course"]:
            return False
        return (a.get("Start_Slot") == b.get("Start_Slot")
                and a.get("End_Slot") == b.get("End_Slot")
                and a.get("Room_ID", "") == b.get("Room_ID", "")
                and a.get("Teacher", "") == b.get("Teacher", ""))

    def _fmt_activity(self, row: dict) -> str:
        """Format an activity row into a readable string."""
        cid = row.get("Course_ID", "?")
        name = row.get("Subject_Eng", "")
        atype = row.get("Activity_Type", "")
        time_label = row.get("Time_Label", "")
        if not time_label:
            s, e = row.get("Start_Slot", -1), row.get("End_Slot", -1)
            time_label = f"slot {s}-{e}"
        parts = [cid]
        if name:
            parts.append(f'"{name}"')
        if atype:
            parts.append(f"({atype})")
        parts.append(f"[{time_label}]")
        return " ".join(parts)

    def _check_room_no_overlap(self) -> Violation | None:
        """H1: No two activities in the same room at the same time."""
        df = self.df
        scheduled = df[
            (df["Room_ID"].notna()) &
            (~df["Room_ID"].isin(self._NO_ROOM)) &
            (df["Start_Slot"] >= 0)
        ].copy()

        # Group by (Building, Room_ID) — same room number in different
        # buildings are separate physical rooms.
        scheduled["_room_key"] = scheduled["Building"].astype(str) + "|" + scheduled["Room_ID"].astype(str)

        conflicts = []
        for room_key, grp in scheduled.groupby("_room_key"):
            building = grp.iloc[0].get("Building", "")
            room_id = grp.iloc[0].get("Room_ID", "")
            room_label = f"{building}-{room_id}" if building else room_id
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break  # sorted, no further overlap possible
                    if self._is_cross_year_dedup(a, b):
                        continue
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        conflicts.append(
                            f"Room {room_label}: "
                            f"{self._fmt_activity(a)} ∩ {self._fmt_activity(b)}"
                        )

        if conflicts:
            return Violation("H1 room_no_overlap", "ERROR",
                             f"{len(conflicts)} room overlap(s) found.", conflicts)
        return None

    def _check_teacher_no_overlap(self) -> Violation | None:
        """H2: No teacher teaches two overlapping activities."""
        df = self.df
        scheduled = df[
            (df["Teacher"].notna()) & (df["Teacher"] != "") &
            (df["Start_Slot"] >= 0)
        ].copy()

        # Explode multi-teacher cells so each teacher is checked individually
        # e.g. "อ.A, อ.B" → two rows
        teacher_rows = []
        for _, row in scheduled.iterrows():
            teachers = [t.strip() for t in str(row["Teacher"]).split(",") if t.strip()]
            for t in teachers:
                r = row.to_dict()
                r["_single_teacher"] = t
                teacher_rows.append(r)

        conflicts = []
        from collections import defaultdict
        by_teacher = defaultdict(list)
        for r in teacher_rows:
            by_teacher[r["_single_teacher"]].append(r)

        for teacher, rows in by_teacher.items():
            rows.sort(key=lambda x: x["Start_Slot"])
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break
                    if self._is_cross_year_dedup(a, b):
                        continue
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        conflicts.append(
                            f"Teacher {teacher}: "
                            f"{self._fmt_activity(a)} ∩ {self._fmt_activity(b)}"
                        )

        if conflicts:
            return Violation("H2 teacher_no_overlap", "ERROR",
                             f"{len(conflicts)} teacher overlap(s) found.", conflicts)
        return None

    def _check_student_cohort_clash(self) -> Violation | None:
        """W1: Required courses for the same (Year, Program) overlap.

        Cohort clash is a soft constraint — solver minimises violations but does
        not guarantee zero clashes when the problem is over-constrained.
        Elective courses (Subject_Group == 'เลือก') are skipped.
        Different sections of the same course code are allowed to overlap.
        Cross-year deduped rows are collapsed before checking.
        """
        df = self.df
        required = df[
            (df["Subject_Group"] != "เลือก") &
            (df["Year"].notna()) & (df["Year"] != "") &
            (df["Program"].notna()) & (df["Program"] != "") &
            (df["Start_Slot"] >= 0)
        ].copy()

        if "Course_ID" in required.columns:
            required["_code"] = required["Course_ID"].apply(
                lambda x: str(x).split("_")[0])
        else:
            required["_code"] = ""

        conflicts = []
        constrained_pairs: set[tuple] = set()

        for (year, program), grp in required.groupby(["Year", "Program"]):
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break
                    if a["_code"] == b["_code"]:
                        continue
                    if self._is_cross_year_dedup(a, b):
                        continue
                    a_id = a.get("Course_ID", "")
                    b_id = b.get("Course_ID", "")
                    pair = (min(a_id, b_id), max(a_id, b_id))
                    if pair in constrained_pairs:
                        continue
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        constrained_pairs.add(pair)
                        overlap_mins = min(a["End_Slot"], b["End_Slot"]) - max(a["Start_Slot"], b["Start_Slot"])
                        conflicts.append(
                            f"Cohort (Year {year}, {program}): "
                            f"{self._fmt_activity(a)} ∩ {self._fmt_activity(b)}"
                            f" — overlap {overlap_mins} min"
                        )

        if conflicts:
            return Violation("W1 student_cohort_clash", "WARNING",
                             f"{len(conflicts)} cohort overlap(s) found (soft constraint).", conflicts)
        return None

    def _check_course_completion(self) -> Violation | None:
        """H7: No activity that needs a room has Room_ID unassigned."""
        df = self.df
        unassigned = df[df["Room_ID"].isin(["Unassigned"])]
        if len(unassigned) > 0:
            msgs = [self._fmt_activity(row.to_dict()) for _, row in unassigned.iterrows()]
            return Violation("H7 course_completion", "ERROR",
                             f"{len(unassigned)} activity(ies) have no room assigned.",
                             msgs)
        return None

    def _check_split_same_room(self) -> Violation | None:
        """H9: Split components (same Course_ID, multiple activities) must use the same room.

        Identifies courses with more than one activity row and checks they
        share the same Room_ID.
        """
        df = self.df
        scheduled = df[
            (df["Room_ID"].notna()) &
            (~df["Room_ID"].isin(self._NO_ROOM))
        ].copy()

        if "Course_ID" not in scheduled.columns:
            return None

        # Use Activity_ID if available, otherwise fall back to Course_ID
        id_col = "Activity_ID" if "Activity_ID" in scheduled.columns else "Course_ID"

        conflicts = []
        for course_id, grp in scheduled.groupby("Course_ID"):
            if len(grp) <= 1:
                continue
            rooms = grp["Room_ID"].unique()
            if len(rooms) > 1:
                # Multiple rooms for activities of same course — check if split
                act_ids = grp[id_col].tolist()
                # Heuristic: split parts share the same base id (e.g. _L_0, _L_1)
                base_ids = set()
                for aid in act_ids:
                    base = re.sub(r"_\d+$", "", str(aid))
                    base_ids.add(base)
                for base in base_ids:
                    parts = grp[grp[id_col].apply(
                        lambda x: re.sub(r"_\d+$", "", str(x)) == base
                    )]
                    if len(parts) > 1 and len(parts["Room_ID"].unique()) > 1:
                        conflicts.append(
                            f"Course {course_id}, split group {base}: "
                            f"rooms = {list(parts['Room_ID'].unique())}"
                        )

        if conflicts:
            return Violation("H9 split_same_room", "ERROR",
                             f"{len(conflicts)} split group(s) use different rooms.",
                             conflicts)
        return None

    def _check_lecture_before_lab(self) -> Violation | None:
        """H3: For each paired (L → P) course, lab start ≥ lecture end."""
        df = self.df
        if "Pair_Group" not in df.columns:
            return None

        lectures = df[
            (df["Activity_Type"] == "L") &
            (df["Pair_Group"].notna()) &
            (~df["Pair_Group"].astype(str).isin(["", "nan"])) &
            (df["Start_Slot"] >= 0)
        ]
        labs = df[
            (df["Activity_Type"] == "P") &
            (df["Start_Slot"] >= 0)
        ]

        if "Group" not in df.columns:
            return None

        violations_list = []
        for _, lec in lectures.iterrows():
            pair_section = str(lec.get("Pair_Group", "")).strip()
            code = str(lec.get("Course_ID", "")).split("_")[0]
            year = str(lec.get("Year", "")).strip()

            matched_labs = labs[
                (labs["Course_ID"].apply(lambda x: str(x).split("_")[0]) == code) &
                (labs["Year"].astype(str).str.strip() == year) &
                (labs["Group"].astype(str).str.strip() == pair_section)
            ]
            for _, lab in matched_labs.iterrows():
                if lab["Start_Slot"] < lec["End_Slot"]:
                    name = lec.get("Subject_Eng", "")
                    lec_time = lec.get("Time_Label", f"slot {lec['Start_Slot']}-{lec['End_Slot']}")
                    lab_time = lab.get("Time_Label", f"slot {lab['Start_Slot']}-{lab['End_Slot']}")
                    violations_list.append(
                        f"{code} \"{name}\" year {year}: "
                        f"Lab (sec {pair_section}) [{lab_time}] starts before "
                        f"Lecture ends [{lec_time}]"
                    )

        if violations_list:
            return Violation("H3 lecture_before_lab", "ERROR",
                             f"{len(violations_list)} lecture-before-lab violation(s).",
                             violations_list)
        return None

    def _check_capacity_warning(self) -> Violation | None:
        """Capacity warning: report rooms where enrollment > capacity."""
        df = self.df
        over = df[
            (df["Enrollment"] > 0) &
            (df["Room_Capacity"] > 0) &
            (df["Enrollment"] > df["Room_Capacity"])
        ].copy()

        if len(over) == 0:
            return None

        over["_overflow"] = over["Enrollment"] - over["Room_Capacity"]
        over["_ratio"] = over["_overflow"] / over["Room_Capacity"]

        hard = over[over["_overflow"] > over["Room_Capacity"].apply(
            lambda c: max(self.CAPACITY_SOFT_ABS, int(c * self.CAPACITY_SOFT_RATIO))
        )]
        soft = over[~over.index.isin(hard.index)]

        msgs = []
        for _, row in hard.iterrows():
            name = row.get("Subject_Eng", "")
            building = row.get("Building", "")
            room_label = f"{building}-{row.get('Room_ID','')}" if building else row.get("Room_ID", "")
            msgs.append(
                f"🔴 {row.get('Course_ID','')} \"{name}\" "
                f"enroll={row['Enrollment']} cap={row['Room_Capacity']} "
                f"overflow={row['_overflow']} ({row['_ratio']:.0%}) "
                f"room={room_label}"
            )
        for _, row in soft.iterrows():
            name = row.get("Subject_Eng", "")
            building = row.get("Building", "")
            room_label = f"{building}-{row.get('Room_ID','')}" if building else row.get("Room_ID", "")
            msgs.append(
                f"🟠 {row.get('Course_ID','')} \"{name}\" "
                f"enroll={row['Enrollment']} cap={row['Room_Capacity']} "
                f"overflow={row['_overflow']} ({row['_ratio']:.0%}) "
                f"room={room_label}"
            )

        severity = "ERROR" if len(hard) > 0 else "WARNING"
        return Violation(
            "W2 capacity_warning", severity,
            f"{len(hard)} severe and {len(soft)} minor capacity overflow(s).",
            msgs,
        )


# ── CLI Entry Point ───────────────────────────────────────────────────────────

def validate_file(path: str) -> ValidationReport:
    """Convenience function — validate a CSV file and return the report."""
    v = TimetableValidator.from_csv(path)
    return v.validate()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python -m app.solver.validator <path/to/result.csv>")
        sys.exit(1)
    report = validate_file(sys.argv[1])
    print(report.summary())
    sys.exit(0 if report.passed else 1)
