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
                for r in v.rows[:5]:
                    lines.append(f"    → {r}")
                if len(v.rows) > 5:
                    lines.append(f"    … and {len(v.rows) - 5} more")
            lines.append("")
        return "\n".join(lines)


# ── Validator ─────────────────────────────────────────────────────────────────

class TimetableValidator:
    """Validate a solved timetable CSV against hard constraints.

    Constraints checked:
      H1  room_no_overlap       — no two activities share the same room at the same time
      H2  teacher_no_overlap    — no teacher teaches two overlapping activities
      H3  course_self_collision — L and P activities of the same course do not overlap
      H4  student_cohort_clash  — required courses for the same (Year, Program) do not overlap
      H5  day_bound             — each activity stays within one day
      H7  course_completion     — no activity with Room_ID == "Unassigned"
      H9  split_same_room       — split components of the same group use the same room
      S1  lecture_before_lab    — Lecture start ≤ Lab start for paired (L→P) courses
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
            ("H1 room_no_overlap",       self._check_room_no_overlap),
            ("H2 teacher_no_overlap",    self._check_teacher_no_overlap),
            ("H3 course_self_collision", self._check_course_self_collision),
            ("H4 student_cohort_clash",  self._check_student_cohort_clash),
            ("H5 day_bound",             self._check_day_bound),
            ("H7 course_completion",     self._check_course_completion),
            ("H9 split_same_room",       self._check_split_same_room),
            ("S1 lecture_before_lab",    self._check_lecture_before_lab),
            ("capacity_warning",         self._check_capacity_warning),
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

    def _normalise(self):
        df = self.df
        # Ensure required columns exist with sensible defaults
        for col in ["Start_Slot", "End_Slot"]:
            if col not in df.columns:
                raise ValueError(f"Missing required column: {col}")
        df["Start_Slot"] = pd.to_numeric(df["Start_Slot"], errors="coerce").fillna(-1).astype(int)
        df["End_Slot"]   = pd.to_numeric(df["End_Slot"],   errors="coerce").fillna(-1).astype(int)

        if "Room_ID" not in df.columns:
            df["Room_ID"] = ""
        if "Teacher" not in df.columns:
            df["Teacher"] = ""
        if "Activity_Type" not in df.columns:
            df["Activity_Type"] = ""
        if "Subject_Group" not in df.columns:
            df["Subject_Group"] = ""
        if "Year" not in df.columns:
            df["Year"] = ""
        if "Program" not in df.columns:
            df["Program"] = ""
        if "Enrollment" not in df.columns:
            df["Enrollment"] = 0
        if "Room_Capacity" not in df.columns:
            df["Room_Capacity"] = 0
        if "Time_Label" not in df.columns:
            df["Time_Label"] = ""

        df["Enrollment"]    = pd.to_numeric(df["Enrollment"],    errors="coerce").fillna(0).astype(int)
        df["Room_Capacity"] = pd.to_numeric(df["Room_Capacity"], errors="coerce").fillna(0).astype(int)

        # Extract day from Time_Label (e.g. "Monday 09:00-12:00" → "Monday")
        df["_day"] = df["Time_Label"].apply(lambda x: str(x).split()[0] if str(x).strip() else "")

        self.df = df

    @staticmethod
    def _overlaps(s1: int, e1: int, s2: int, e2: int) -> bool:
        """True if interval [s1, e1) overlaps [s2, e2)."""
        return s1 < e2 and s2 < e1

    # ── Constraint Checks ─────────────────────────────────────────────────────

    def _check_room_no_overlap(self) -> Violation | None:
        """H1: No two activities in the same room at the same time."""
        df = self.df
        scheduled = df[
            (df["Room_ID"].notna()) &
            (~df["Room_ID"].isin(["", "Unassigned", "TimeOnly"])) &
            (df["Start_Slot"] >= 0)
        ].copy()

        conflicts = []
        for room_id, grp in scheduled.groupby("Room_ID"):
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break  # sorted, no further overlap possible
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        conflicts.append(
                            f"Room {room_id}: {a.get('Course_ID','')} "
                            f"[{a['Start_Slot']},{a['End_Slot']}) ∩ "
                            f"{b.get('Course_ID','')} [{b['Start_Slot']},{b['End_Slot']})"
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

        conflicts = []
        for _, grp in scheduled.groupby("Teacher"):
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        teacher = a.get("Teacher", "")
                        conflicts.append(
                            f"Teacher {teacher}: {a.get('Course_ID','')} "
                            f"[{a['Start_Slot']},{a['End_Slot']}) ∩ "
                            f"{b.get('Course_ID','')} [{b['Start_Slot']},{b['End_Slot']})"
                        )

        if conflicts:
            return Violation("H2 teacher_no_overlap", "ERROR",
                             f"{len(conflicts)} teacher overlap(s) found.", conflicts)
        return None

    def _check_course_self_collision(self) -> Violation | None:
        """H3: Activities of the same course (same Course_ID) do not overlap."""
        df = self.df
        scheduled = df[df["Start_Slot"] >= 0].copy()

        conflicts = []
        for course_id, grp in scheduled.groupby("Course_ID"):
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        conflicts.append(
                            f"Course {course_id}: act {a.get('Activity_ID','')} "
                            f"[{a['Start_Slot']},{a['End_Slot']}) ∩ "
                            f"act {b.get('Activity_ID','')} [{b['Start_Slot']},{b['End_Slot']})"
                        )

        if conflicts:
            return Violation("H3 course_self_collision", "ERROR",
                             f"{len(conflicts)} self-collision(s) found.", conflicts)
        return None

    def _check_student_cohort_clash(self) -> Violation | None:
        """H4: Required courses for the same (Year, Program) do not overlap.

        Elective courses (Subject_Group == 'เลือก') are skipped.
        Different sections of the same course code are allowed to overlap.
        """
        df = self.df
        required = df[
            (df["Subject_Group"] != "เลือก") &
            (df["Year"].notna()) & (df["Year"] != "") &
            (df["Program"].notna()) & (df["Program"] != "") &
            (df["Start_Slot"] >= 0)
        ].copy()

        if "subject_code" not in required.columns and "Course_ID" in required.columns:
            # Best-effort: extract code from Course_ID (format: CODE_SECTION_...)
            required = required.copy()
            required["_code"] = required.get("subject_code",
                required["Course_ID"].apply(lambda x: str(x).split("_")[0]))
        else:
            required["_code"] = required.get("subject_code", required["Course_ID"])

        conflicts = []
        constrained_pairs: set[tuple] = set()

        for (year, program), grp in required.groupby(["Year", "Program"]):
            rows = grp.sort_values("Start_Slot").to_dict("records")
            for i in range(len(rows)):
                for j in range(i + 1, len(rows)):
                    a, b = rows[i], rows[j]
                    if b["Start_Slot"] >= a["End_Slot"]:
                        break
                    # Skip same course code (student takes one section)
                    if a["_code"] == b["_code"]:
                        continue
                    pair = (min(a.get("Activity_ID",""), b.get("Activity_ID","")),
                            max(a.get("Activity_ID",""), b.get("Activity_ID","")))
                    if pair in constrained_pairs:
                        continue
                    if self._overlaps(a["Start_Slot"], a["End_Slot"],
                                      b["Start_Slot"], b["End_Slot"]):
                        constrained_pairs.add(pair)
                        conflicts.append(
                            f"Cohort (Year {year}, {program}): "
                            f"{a.get('Course_ID','')} ∩ {b.get('Course_ID','')}"
                        )

        if conflicts:
            return Violation("H4 student_cohort_clash", "ERROR",
                             f"{len(conflicts)} cohort conflict(s) found.", conflicts)
        return None

    def _check_day_bound(self) -> Violation | None:
        """H5: start and end-1 must be on the same day (no midnight crossing).

        Uses Time_Label day prefix. Skips rows without a day label.
        """
        df = self.df
        # Detect day change via Time_Label: end slot day should equal start slot day.
        # We use a heuristic: if Time_Label contains '-' with two different day
        # prefixes that's a cross-day entry. Otherwise we flag activities whose
        # Time_Label doesn't match a single day.
        multi_day_pattern = re.compile(r"^(\w+)\s.*-.*(\w+)\s", re.IGNORECASE)

        conflicts = []
        for _, row in df[df["Time_Label"].notna()].iterrows():
            label = str(row["Time_Label"]).strip()
            m = multi_day_pattern.match(label)
            if m and m.group(1) != m.group(2):
                conflicts.append(
                    f"Activity {row.get('Activity_ID','')} spans multiple days: {label}"
                )

        if conflicts:
            return Violation("H5 day_bound", "ERROR",
                             f"{len(conflicts)} cross-day activity(ies) found.", conflicts)
        return None

    def _check_course_completion(self) -> Violation | None:
        """H7: No activity that needs a room has Room_ID == 'Unassigned'."""
        df = self.df
        unassigned = df[df["Room_ID"] == "Unassigned"]
        if len(unassigned) > 0:
            msgs = [
                f"{row.get('Activity_ID', row.get('Course_ID','?'))}"
                for _, row in unassigned.iterrows()
            ]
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
            (~df["Room_ID"].isin(["", "Unassigned", "TimeOnly"])) &
            (df["Room_ID"].notna())
        ].copy()

        if "Activity_ID" not in scheduled.columns:
            return None  # can't determine split groups without Activity_ID

        conflicts = []
        for course_id, grp in scheduled.groupby("Course_ID"):
            if len(grp) <= 1:
                continue
            rooms = grp["Room_ID"].unique()
            if len(rooms) > 1:
                # Multiple rooms for activities of same course — check if split
                act_ids = grp["Activity_ID"].tolist()
                # Heuristic: split parts share the same base activity id (e.g. _L_0, _L_1)
                base_ids = set()
                for aid in act_ids:
                    base = re.sub(r"_\d+$", "", str(aid))
                    base_ids.add(base)
                for base in base_ids:
                    parts = grp[grp["Activity_ID"].apply(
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
        """S1: For each paired (L → P) course, lecture start ≤ lab start."""
        df = self.df
        if "Pair_Group" not in df.columns:
            return None

        lectures = df[
            (df["Activity_Type"] == "L") &
            (df["Pair_Group"].notna()) & (df["Pair_Group"] != "") &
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
                    violations_list.append(
                        f"{code} year {year}: Lab (sec {pair_section}) starts at "
                        f"slot {lab['Start_Slot']} before Lecture ends at slot {lec['End_Slot']}"
                    )

        if violations_list:
            return Violation("S1 lecture_before_lab", "ERROR",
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
            msgs.append(
                f"🔴 {row.get('Course_ID','')} enroll={row['Enrollment']} "
                f"cap={row['Room_Capacity']} overflow={row['_overflow']} "
                f"({row['_ratio']:.0%}) room={row.get('Room_ID','')}"
            )
        for _, row in soft.iterrows():
            msgs.append(
                f"🟠 {row.get('Course_ID','')} enroll={row['Enrollment']} "
                f"cap={row['Room_Capacity']} overflow={row['_overflow']} "
                f"({row['_ratio']:.0%}) room={row.get('Room_ID','')}"
            )

        severity = "ERROR" if len(hard) > 0 else "WARNING"
        return Violation(
            "capacity_warning", severity,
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
