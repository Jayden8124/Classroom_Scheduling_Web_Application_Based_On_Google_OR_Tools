from collections import defaultdict

from ortools.sat.python import cp_model

from .config import ConfigSingleton

# ===== Column Name Constants =====
# เปลี่ยนที่เดียวถ้าชื่อคอลัมน์ใน CSV เปลี่ยน
COL_ENROLLMENT = "ลง"
COL_CAPACITY = "จำนวนที่นั่ง"
COL_COURSE_CODE = "รหัสวิชา"
COL_SECTION = "กลุ่มเรียน"
COL_YEAR = "ชั้นปี"
COL_PAIR = "กลุ่มจับคู่"
COL_PROGRAM = "หลักสูตร"
COL_SUBJECT_GROUP = "กลุ่มวิชา"
COL_TYPE_HINT = "type_hint"

# Subject-group value that marks a course as elective (free to overlap)
_ELECTIVE = "เลือก"


class Constraints:
    def __init__(self, model, all_vars, data, config=None, locked_rooms=None):
        self.model = model
        self.all_vars = all_vars
        self.data = data
        self.config = config or ConfigSingleton.get()
        self.locked_rooms = locked_rooms or {}  # {activity_id: room_id}
        self.use_assumptions = True
        self.assumptions = {}
        self.assumption_details = {}

        # Precompute shared lookups
        self._courses = data["courses"]
        self._rooms = data["rooms"]
        self._time_slots = data.get("time_slots", [])
        self._days = data.get("time_config", {}).get("days", [])
        self._horizon = len(self._time_slots) if self._time_slots else 0
        self._slot_day_map = self._build_slot_day_map()

    # =====================================================================
    #  Shared Helpers
    # =====================================================================

    def _build_slot_day_map(self):
        """สร้าง mapping: slot_index -> day_index (ใช้ร่วมทั้ง hard + soft)"""
        if not self._time_slots or not self._days:
            return []
        day_index = {d: i for i, d in enumerate(self._days)}
        return [day_index.get(s["day"], 0) for s in self._time_slots]

    def _slot_day_tuples(self):
        """คู่ (slot_index, day_index) สำหรับ AddAllowedAssignments"""
        return [(i, self._slot_day_map[i]) for i in range(len(self._time_slots))]

    def _iter_activities(self):
        """Yield (course_dict, act_id, act_dict) สำหรับทุก activity"""
        for c in self._courses:
            for act_id, act in self.all_vars[c["id"]]["activities"].items():
                yield c, act_id, act

    def _iter_room_activities(self):
        """Yield (course_dict, act_id, act_dict) only for activities that need rooms."""
        for c, act_id, act in self._iter_activities():
            if act.get("needs_room", True):
                yield c, act_id, act

    def _get_enrollment(self, course):
        return self._to_int(course.get(COL_ENROLLMENT, 0))

    def _get_capacity(self, room):
        return self._to_int(room.get(COL_CAPACITY, 0))

    def _course_field(self, course, col):
        return str(course.get(col, "")).strip()

    # =====================================================================
    #  Hard Constraints
    # =====================================================================

    def add_hard_constraints(self, use_assumptions=True):
        self.use_assumptions = use_assumptions
        print(f"Adding Hard Constraints (assumptions={'ON' if use_assumptions else 'OFF'})")
        self._add_room_no_overlap()
        self._add_teacher_no_overlap()
        self._add_lecture_before_lab()
        self._add_course_completion()
        self._add_split_same_room()

        if use_assumptions and self.assumptions:
            self.model.AddAssumptions(list(self.assumptions.values()))
            self.data["assumption_details"] = self.assumption_details
            self.data["assumption_vars"] = dict(self.assumptions)

    def _add_room_no_overlap(self):
        """ห้องเดียวกันห้ามมีวิชาซ้อนทับกันในช่วงเวลาเดียวกัน"""
        for r in self._rooms:
            r_id = r["id"]
            intervals = [
                act["rooms"][r_id]["opt_interval"]
                for _, _, act in self._iter_room_activities()
                if r_id in act["rooms"]
            ]
            if intervals:
                a = self._assumption("room_no_overlap", detail={"room_id": r_id})
                self._apply_enforcement(self.model.AddNoOverlap(intervals), a)

    def _add_teacher_no_overlap(self):
        """อาจารย์คนเดียวกันห้ามสอนหลายวิชาในเวลาเดียวกัน"""
        for teacher in self.data.get("teachers", []):
            seen = set()
            intervals = []
            a = self._assumption("teacher_no_overlap", detail={"teacher": teacher})
            for c, act_id, act in self._iter_activities():
                if teacher not in c.get("teacher_list", []):
                    continue
                key = (c["id"], act_id)
                if key in seen:
                    continue
                seen.add(key)
                intervals.append(act["interval"])
            if intervals:
                self._apply_enforcement(self.model.AddNoOverlap(intervals), a)

    def _add_lecture_before_lab(self):
        """Lecture ต้องมาก่อน Lab (ตาม กลุ่มจับคู่) — Hard constraint with assumption.

        กลุ่มจับคู่ รองรับหลายค่าคั่นด้วย comma เช่น "3,4" หมายถึง L นี้จับคู่กับ
        P sec 3 และ P sec 4 (กรณีทฤษฎีเรียนรวมแต่ปฏิบัติแยก)
        """
        course_map = {}
        for c in self._courses:
            code = self._course_field(c, COL_COURSE_CODE)
            section = self._course_field(c, COL_SECTION)
            year = self._course_field(c, COL_YEAR)
            ctype = self._course_field(c, COL_TYPE_HINT).upper()
            if code and section and year and ctype:
                course_map[(code, section, year, ctype)] = c["id"]

        for c in self._courses:
            code = self._course_field(c, COL_COURSE_CODE)
            year = self._course_field(c, COL_YEAR)
            lecture_section = self._course_field(c, COL_SECTION)
            pair_field = self._course_field(c, COL_PAIR)
            ctype = self._course_field(c, COL_TYPE_HINT).upper()

            if not (code and year and lecture_section and pair_field) or ctype != "L":
                continue

            # Support comma-separated pair sections e.g. "3,4"
            pair_sections = [s.strip() for s in pair_field.split(",") if s.strip()]

            for pair_section in pair_sections:
                lab_id = course_map.get((code, pair_section, year, "P"))
                if not lab_id or lab_id not in self.all_vars:
                    continue

                for l_act in self.all_vars[c["id"]]["activities"].values():
                    for p_act in self.all_vars[lab_id]["activities"].values():
                        a = self._assumption(
                            "lecture_before_lab",
                            detail={
                                "course_code": code,
                                "year": year,
                                "lecture_section": lecture_section,
                                "lab_section": pair_section,
                            },
                        )
                        self._apply_enforcement(
                            self.model.Add(p_act["start"] >= l_act["end"]), a
                        )

    def _add_course_completion(self):
        """ทุกกิจกรรมที่ต้องการห้องต้องถูกจัดลงห้องพอดี 1 ห้อง"""
        for _, _, act in self._iter_room_activities():
            a = self._assumption(
                "course_completion", detail={"activity": act["interval"].Name()}
            )
            self._apply_enforcement(
                self.model.Add(
                    sum(v["is_present"] for v in act["rooms"].values()) == 1
                ), a
            )

    def _add_split_same_room(self):
        """All components in a split group must use the same room."""
        split_groups: dict[str, list[tuple[str, dict]]] = {}
        for c in self._courses:
            for comp in c.get("components", []):
                sg = comp.get("split_group")
                if not sg:
                    continue
                act_id = comp["id"]
                act = self.all_vars[c["id"]]["activities"].get(act_id)
                if act and act.get("needs_room", True):
                    split_groups.setdefault(sg, []).append((act_id, act))

        count = 0
        for sg, members in split_groups.items():
            if len(members) <= 1:
                continue
            a = self._assumption("split_same_room", detail={"split_group": sg[:40]})
            for r in self._rooms:
                r_id = r["id"]
                if r_id not in members[0][1]["rooms"]:
                    continue
                first_pres = members[0][1]["rooms"][r_id]["is_present"]
                for k in range(1, len(members)):
                    if r_id not in members[k][1]["rooms"]:
                        continue
                    self._apply_enforcement(
                        self.model.Add(
                            first_pres == members[k][1]["rooms"][r_id]["is_present"]
                        ), a
                    )
            count += 1

        if count:
            print(f"  [Split Same-Room] {count} split groups constrained to same room")

    def _add_student_cohort_clash(self):
        """Required courses for the same (year, program) must not overlap."""
        canonical_cohorts = self.data.get("canonical_cohorts", {})
        cohort_activities: dict[tuple[str, str], list[tuple[str, dict, str]]] = {}
        elective_count = 0

        for c, act_id, act in self._iter_activities():
            subject_group = self._course_field(c, COL_SUBJECT_GROUP)
            if subject_group == _ELECTIVE:
                elective_count += 1
                continue
            year = self._course_field(c, COL_YEAR)
            if not year:
                continue
            subject_code = self._course_field(c, COL_COURSE_CODE)
            canonical_id = c.get("canonical_id", c["id"])
            cohort_infos = canonical_cohorts.get(canonical_id, [])
            cohort_keys: set[tuple[str, str]] = set()
            program = self._course_field(c, COL_PROGRAM)
            if program:
                cohort_keys.add((year, program))
            for info in cohort_infos:
                info_sg = info.get("subject_group", "").strip()
                if info_sg == _ELECTIVE:
                    continue
                info_year = info.get("year", "").strip()
                info_program = info.get("program", "").strip()
                if info_year and info_program:
                    cohort_keys.add((info_year, info_program))
            for key in cohort_keys:
                cohort_activities.setdefault(key, []).append(
                    (act_id, act, subject_code)
                )

        count = 0
        skipped = 0
        constrained_pairs: set[tuple[str, str]] = set()

        for (year, program), acts in cohort_activities.items():
            seen_ids: set[str] = set()
            unique_acts: list[tuple[str, dict, str]] = []
            for aid, a_act, a_code in acts:
                if aid not in seen_ids:
                    seen_ids.add(aid)
                    unique_acts.append((aid, a_act, a_code))
            if len(unique_acts) <= 1:
                continue
            a_cohort = self._assumption(
                "student_cohort_clash",
                detail={"year": year, "program": program[:40]},
            )
            prefix = f"cohort_{year}_{program[:20]}"
            for i in range(len(unique_acts)):
                aid, a_act, a_code = unique_acts[i]
                for j in range(i + 1, len(unique_acts)):
                    bid, b_act, b_code = unique_acts[j]
                    if a_code and b_code and a_code == b_code:
                        continue
                    pair_key = (min(aid, bid), max(aid, bid))
                    if pair_key in constrained_pairs:
                        continue
                    constrained_pairs.add(pair_key)
                    a_before_b = self.model.NewBoolVar(f"{prefix}_{aid}_before_{bid}")
                    b_before_a = self.model.NewBoolVar(f"{prefix}_{bid}_before_{aid}")
                    self._apply_enforcement(
                        self.model.Add(a_act["end"] <= b_act["start"]),
                        a_before_b, a_cohort,
                    )
                    self._apply_enforcement(
                        self.model.Add(b_act["end"] <= a_act["start"]),
                        b_before_a, a_cohort,
                    )
                    self._apply_enforcement(
                        self.model.AddBoolOr([a_before_b, b_before_a]),
                        a_cohort,
                    )
                    count += 1

        if skipped:
            print(f"  [Cohort Clash] Skipped {skipped} groups (total slots > horizon)")
        print(f"  [Cohort Clash] {len(cohort_activities)} cohort groups (year, program), "
              f"{count} pairwise constraints (required only, {elective_count} elective activities skipped)")

    def _add_cohort_clash_soft(self) -> list:
        """Soft penalty for required courses of the same cohort overlapping.

        For each pair of required activities in the same (year, program) cohort,
        adds a binary clash_var=1 if they overlap. The weighted sum of clash_vars
        is minimised as the highest-priority soft objective.

        Returns a list of BoolVar penalty terms (each = 1 when a clash occurs).
        """
        canonical_cohorts = self.data.get("canonical_cohorts", {})
        cohort_activities: dict[tuple[str, str], list[tuple[str, dict, str]]] = {}
        elective_count = 0

        for c, act_id, act in self._iter_activities():
            subject_group = self._course_field(c, COL_SUBJECT_GROUP)
            if subject_group == _ELECTIVE:
                elective_count += 1
                continue
            year = self._course_field(c, COL_YEAR)
            if not year:
                continue
            subject_code = self._course_field(c, COL_COURSE_CODE)
            canonical_id = c.get("canonical_id", c["id"])
            cohort_infos = canonical_cohorts.get(canonical_id, [])
            cohort_keys: set[tuple[str, str]] = set()
            program = self._course_field(c, COL_PROGRAM)
            if program:
                cohort_keys.add((year, program))
            for info in cohort_infos:
                info_sg = info.get("subject_group", "").strip()
                if info_sg == _ELECTIVE:
                    continue
                info_year = info.get("year", "").strip()
                info_program = info.get("program", "").strip()
                if info_year and info_program:
                    cohort_keys.add((info_year, info_program))
            for key in cohort_keys:
                cohort_activities.setdefault(key, []).append(
                    (act_id, act, subject_code)
                )

        terms: list = []
        count = 0
        constrained_pairs: set[tuple[str, str]] = set()

        for (year, program), acts in cohort_activities.items():
            seen_ids: set[str] = set()
            unique_acts: list[tuple[str, dict, str]] = []
            for aid, a_act, a_code in acts:
                if aid not in seen_ids:
                    seen_ids.add(aid)
                    unique_acts.append((aid, a_act, a_code))
            if len(unique_acts) <= 1:
                continue
            prefix = f"sc_{year}_{program[:15]}"
            for i in range(len(unique_acts)):
                aid, a_act, a_code = unique_acts[i]
                for j in range(i + 1, len(unique_acts)):
                    bid, b_act, b_code = unique_acts[j]
                    if a_code and b_code and a_code == b_code:
                        continue
                    pair_key = (min(aid, bid), max(aid, bid))
                    if pair_key in constrained_pairs:
                        continue
                    constrained_pairs.add(pair_key)

                    a_before_b = self.model.NewBoolVar(f"{prefix}_{aid}_ab_{bid}")
                    b_before_a = self.model.NewBoolVar(f"{prefix}_{bid}_ba_{aid}")
                    clash = self.model.NewBoolVar(f"{prefix}_clash_{aid}_{bid}")

                    # Enforce ordering direction when chosen
                    self.model.Add(a_act["end"] <= b_act["start"]).OnlyEnforceIf(a_before_b)
                    self.model.Add(b_act["end"] <= a_act["start"]).OnlyEnforceIf(b_before_a)

                    # At least one must hold; clash=1 only when neither ordering holds
                    self.model.AddBoolOr([a_before_b, b_before_a, clash])
                    self.model.AddImplication(a_before_b, clash.Not())
                    self.model.AddImplication(b_before_a, clash.Not())

                    terms.append(clash)
                    count += 1

        print(f"  [Cohort Clash Soft] {len(cohort_activities)} cohort groups, "
              f"{count} pairs ({elective_count} elective skipped)")
        return terms

    # =====================================================================
    #  Soft Constraints
    # =====================================================================

    # ── Weight profiles ───────────────────────────────────────────────────────
    # "room_balance" objective → room utilisation dominates everything else.
    # Default (None / any other value) → priority order as documented in config.py.
    _WEIGHT_PROFILES: dict[str, dict[str, int]] = {
        "room_balance": {
            "cohort_clash":   500,
            "cross_teaching": 200,
            "split_same_day": 150,
            "same_room":      100,
            "day_balance":     60,
            "day_compact":      8,   # normalized for span-based raw ~75
            "teacher_idle":     1,   # normalized for span-based raw ~3400
            "over_capacity":    3,
            "room_balance":   300,   # dominant when explicitly chosen
            "capacity_waste":   1,
        },
    }

    def _resolve_weights(self, objective: str | None) -> dict[str, int]:
        """Return the weight dict for the given objective key.

        Falls back to config defaults (balanced profile) for any unknown key.
        """
        key = (objective or "").strip().lower().replace(" ", "_")
        if key in self._WEIGHT_PROFILES:
            return self._WEIGHT_PROFILES[key]
        # Default balanced profile — values come from config
        return {
            "cohort_clash":   self.config.weight_cohort_clash,
            "over_capacity":  self.config.weight_over_capacity,
            "cross_teaching": self.config.weight_cross_teaching,
            "split_same_day": self.config.weight_split_same_day,
            "same_room":      self.config.weight_same_room,
            "room_balance":   self.config.weight_room_balance,
            "day_balance":    self.config.weight_day_balance,
            "teacher_idle":   self.config.weight_teacher_idle,
            "day_compact":    self.config.weight_day_compact,
            "capacity_waste": self.config.weight_capacity_waste,
        }

    def add_soft_constraints(self, objective: str | None = None):
        """Build all soft constraints and minimise the weighted sum of penalty terms.

        Weight profile is chosen by *objective*:
          "room_balance" → room utilisation dominates (weight 300).
          None / anything else → balanced profile from config.py.

        Always optimises — pure-feasibility is handled in Phase 1.
        """
        w = self._resolve_weights(objective)
        print(f"Adding Soft Constraints (objective={objective!r})")

        penalty_groups: dict[str, tuple] = {}  # name → (sum_var, weight)
        obj_terms: list = []

        def _register(name: str, weight: int, raw_terms: list):
            """Store per-category sum var for breakdown, accumulate weighted terms."""
            if not raw_terms:
                return
            sum_var = self.model.NewIntVar(0, 10_000_000, f"breakdown_{name}")
            self.model.Add(sum_var == sum(raw_terms))
            penalty_groups[name] = (sum_var, weight)
            obj_terms.extend(weight * t for t in raw_terms)

        # ── Cohort clash (soft) — highest priority ────────────────────────────
        cohort_terms = self._add_cohort_clash_soft()
        _register("cohort_clash", w["cohort_clash"], cohort_terms)

        # ── Over-capacity (tiered) ────────────────────────────────────────────
        over_cap = self._add_over_capacity_penalty()
        if over_cap:
            total_overcap = self.model.NewIntVar(0, 10_000_000, "total_over_capacity")
            self.model.Add(total_overcap == sum(over_cap))
            _register("over_capacity", w["over_capacity"], [total_overcap])

        # ── Capacity waste ────────────────────────────────────────────────────
        waste_terms, room_usage_counts, total_activities = self._add_capacity_waste()
        if waste_terms:
            # รวมเป็น 1 term เพื่อควบคุม scale (raw ~9000 จากหลายร้อย terms)
            total_waste = self.model.NewIntVar(0, 10_000_000, "total_capacity_waste")
            self.model.Add(total_waste == sum(waste_terms))
            _register("capacity_waste", w["capacity_waste"], [total_waste])

        # ── Room usage balance ────────────────────────────────────────────────
        balance_terms = self._add_room_balance(room_usage_counts, total_activities)
        if balance_terms:
            _register("room_balance", w["room_balance"], [balance_terms[0]])  # max-min
            if len(balance_terms) > 1:
                # deviation weight = 1/10 ของ range weight เพื่อไม่ให้ scale ระเบิด
                dev_weight = max(1, w["room_balance"] // 10)
                _register("room_deviation", dev_weight, [balance_terms[1]])

        # ── Day balance + compactness ─────────────────────────────────────────
        day_terms = self._add_day_balance_and_compactness()
        if day_terms:
            _register("day_balance", w["day_balance"], [day_terms[0]])
            if len(day_terms) > 1:
                # รวม span ทุกวันเป็น 1 term เพื่อควบคุม scale
                total_compact = self.model.NewIntVar(
                    0, 10_000_000, "total_day_compact")
                self.model.Add(total_compact == sum(day_terms[1:]))
                _register("day_compact", w["day_compact"], [total_compact])

        # ── Same-room consistency ─────────────────────────────────────────────
        same_room_terms = self._add_same_room_consistency()
        _register("same_room", w["same_room"], same_room_terms)

        # ── Split same-day ────────────────────────────────────────────────────
        split_day_terms = self._add_split_same_day_soft()
        _register("split_same_day", w["split_same_day"], split_day_terms)

        # ── Teacher idle time ─────────────────────────────────────────────────
        idle_terms = self._add_teacher_idle_time()
        if idle_terms:
            # รวม span ทุก (อาจารย์, วัน) เป็น 1 term เพื่อควบคุม scale
            total_idle = self.model.NewIntVar(
                0, 10_000_000, "total_teacher_idle")
            self.model.Add(total_idle == sum(idle_terms))
            _register("teacher_idle", w["teacher_idle"], [total_idle])

        # ── Cross-teaching same-day (ไขว้) ───────────────────────────────────
        cross_terms = self._add_cross_teaching_same_day()
        _register("cross_teaching", w["cross_teaching"], cross_terms)

        # Store for post-solve breakdown reporting in solver.py
        self.data["penalty_groups"] = penalty_groups

        if obj_terms:
            self.model.Minimize(sum(obj_terms))
            print(f"  [Objective] Minimising weighted sum — {len(obj_terms)} terms "
                  f"across {len(penalty_groups)} categories")

    # ── Soft helpers ──────────────────────────────────────────────────────────

    def _add_over_capacity_penalty(self) -> list:
        """Tiered soft penalty for room overflow.

        - Overflow ≤ threshold (10% of capacity or abs_limit): normal coeff
        - Overflow > threshold: 2× coeff  (was hard-forbidden in old H6)

        Locked room–activity pairs are excluded; capacity warnings for locked
        rooms are handled in the frontend UI instead.
        """
        threshold_abs = self.config.capacity_soft_overflow_abs
        threshold_ratio = self.config.capacity_soft_overflow_ratio
        locked_pairs = {(act_id, room_id) for act_id, room_id in self.locked_rooms.items()}

        terms = []
        for c, act_id, act in self._iter_room_activities():
            enrollment = self._get_enrollment(c)
            if enrollment <= 0:
                continue
            for r in self._rooms:
                r_id = r["id"]
                if r_id not in act["rooms"]:
                    continue
                capacity = self._get_capacity(r)
                if capacity <= 0 or enrollment <= capacity:
                    continue
                if (act_id, r_id) in locked_pairs:
                    continue
                overflow = enrollment - capacity
                coeff = self._scaled_ratio(overflow, enrollment)
                allowed = max(threshold_abs, int(capacity * threshold_ratio))
                if overflow > allowed:
                    coeff = coeff * 2  # higher tier penalty
                terms.append(coeff * act["rooms"][r_id]["is_present"])
        return terms

    def _add_split_same_day_soft(self) -> list:
        """Soft preference: split components should land on the same day.

        Returns BoolVar.Not() penalty terms — each fires when a split pair is
        NOT scheduled on the same day.  Replaces the old hard constraint (H8).
        """
        if not self._time_slots or not self._days:
            return []
        tuples = self._slot_day_tuples()
        num_days = len(self._days)

        split_groups: dict[str, list[tuple[str, dict]]] = {}
        for c in self._courses:
            for comp in c.get("components", []):
                sg = comp.get("split_group")
                if not sg:
                    continue
                act_id = comp["id"]
                act = self.all_vars[c["id"]]["activities"].get(act_id)
                if act:
                    split_groups.setdefault(sg, []).append((act_id, act))

        terms = []
        count = 0
        for sg, members in split_groups.items():
            if len(members) <= 1:
                continue
            day_vars = []
            for act_id, act in members:
                dv = self.model.NewIntVar(0, num_days - 1, f"split_sd_{act_id}")
                self.model.AddAllowedAssignments([act["start"], dv], tuples)
                day_vars.append(dv)
            for k in range(1, len(day_vars)):
                same = self.model.NewBoolVar(f"split_sd_eq_{sg[:20]}_{k}")
                self.model.Add(day_vars[0] == day_vars[k]).OnlyEnforceIf(same)
                self.model.Add(day_vars[0] != day_vars[k]).OnlyEnforceIf(same.Not())
                terms.append(same.Not())
                count += 1

        if count:
            print(f"  [Split Same-Day Soft] {count} same-day preferences")
        return terms

    def _add_teacher_idle_time(self) -> list:
        """Soft: minimise teacher idle gaps within each day.

        For each (teacher, day) pair with ≥2 activities, span
        (max_end − min_start) approximates idle time — teaching duration is
        fixed so minimising span = minimising gaps between classes.
        """
        if not self._time_slots or not self._days:
            return []
        num_days = len(self._days)
        tuples = self._slot_day_tuples()
        terms = []

        for teacher in self.data.get("teachers", []):
            teacher_acts: list[tuple[str, dict]] = []
            seen: set[str] = set()
            for c, act_id, act in self._iter_activities():
                if teacher not in c.get("teacher_list", []):
                    continue
                if act_id in seen:
                    continue
                seen.add(act_id)
                teacher_acts.append((act_id, act))

            if len(teacher_acts) < 2:
                continue

            # One day_var per activity (reused across all day-loop iterations)
            act_day_vars: dict[str, object] = {}
            t_key = teacher[:12].replace(" ", "_")
            for act_id, act in teacher_acts:
                dv = self.model.NewIntVar(0, num_days - 1, f"tidle_dv_{t_key}_{act_id}")
                self.model.AddAllowedAssignments([act["start"], dv], tuples)
                act_day_vars[act_id] = dv

            for d_idx, d_name in enumerate(self._days):
                bools_acts = []
                for act_id, act in teacher_acts:
                    on_day = self.model.NewBoolVar(
                        f"tidle_{t_key}_{act_id}_d{d_idx}"
                    )
                    self.model.Add(act_day_vars[act_id] == d_idx).OnlyEnforceIf(on_day)
                    self.model.Add(act_day_vars[act_id] != d_idx).OnlyEnforceIf(on_day.Not())
                    bools_acts.append((on_day, act))

                span = self._compute_span(f"tidle_{t_key}_{d_name}", bools_acts)
                if span is not None:
                    terms.append(span)

        print(f"  [Teacher Idle Time] {len(terms)} span terms")
        return terms

    def _add_cross_teaching_same_day(self) -> list:
        """Soft preference: cross-taught sections (same course_code + shared teacher
        + different section + same activity type) should land on the same day.

        teacher_no_overlap already prevents time overlap, so this adds only the
        same-day nudge (ไขว้ — same day, different time slots, alternating).
        """
        if not self._time_slots or not self._days:
            return []
        num_days = len(self._days)
        tuples = self._slot_day_tuples()

        code_type_groups: dict[tuple, list] = defaultdict(list)
        for c in self._courses:
            code = self._course_field(c, COL_COURSE_CODE)
            if not code:
                continue
            for act_id, act in self.all_vars[c["id"]]["activities"].items():
                code_type_groups[(code, act.get("type"))].append((c, act_id, act))

        obj_terms: list = []
        seen_pairs: set[frozenset] = set()
        pair_count = 0

        for (code, _), members in code_type_groups.items():
            if len(members) <= 1:
                continue
            for i in range(len(members)):
                c_i, aid_i, act_i = members[i]
                section_i = self._course_field(c_i, COL_SECTION)
                teachers_i = set(c_i.get("teacher_list", []))
                for j in range(i + 1, len(members)):
                    c_j, aid_j, act_j = members[j]
                    section_j = self._course_field(c_j, COL_SECTION)
                    if section_i and section_j and section_i == section_j:
                        continue
                    if not teachers_i & set(c_j.get("teacher_list", [])):
                        continue
                    pair_key = frozenset({(c_i["id"], aid_i), (c_j["id"], aid_j)})
                    if pair_key in seen_pairs:
                        continue
                    seen_pairs.add(pair_key)

                    day_i = self.model.NewIntVar(0, num_days - 1, f"cross_di_{aid_i}_{aid_j}")
                    day_j = self.model.NewIntVar(0, num_days - 1, f"cross_dj_{aid_i}_{aid_j}")
                    self.model.AddAllowedAssignments([act_i["start"], day_i], tuples)
                    self.model.AddAllowedAssignments([act_j["start"], day_j], tuples)

                    same_day = self.model.NewBoolVar(f"cross_sd_{aid_i}__{aid_j}")
                    self.model.Add(day_i == day_j).OnlyEnforceIf(same_day)
                    self.model.Add(day_i != day_j).OnlyEnforceIf(same_day.Not())
                    obj_terms.append(same_day.Not())
                    pair_count += 1

        print(f"  [Cross-Teaching Same-Day] {pair_count} cross-section pairs")
        return obj_terms

    def _add_capacity_waste(self):
        """โทษการใช้ห้องใหญ่เกินจำเป็น + รวบรวม room usage counts

        ลงโทษเฉพาะห้องที่ว่างเกิน 30% ของความจุเท่านั้น
        เช่น นักศึกษา 78 คน ห้อง 80 (waste 2.5%) → ไม่โทษ
             นักศึกษา 78 คน ห้อง 120 (waste 35%) → โทษ
        """
        waste_threshold_ratio = 0.30  # ว่างเกิน 30% ค่อยลงโทษ
        penalty_terms = []
        room_usage_counts = {}
        total_activities = 0

        for c, _, act in self._iter_room_activities():
            enrollment = self._get_enrollment(c)
            total_activities += 1
            for r in self._rooms:
                r_id = r["id"]
                if r_id not in act["rooms"]:
                    continue
                capacity = self._get_capacity(r)
                is_present = act["rooms"][r_id]["is_present"]
                if capacity > 0 and enrollment > 0 and capacity >= enrollment:
                    waste = capacity - enrollment
                    waste_ratio = waste / capacity
                    if waste_ratio > waste_threshold_ratio:
                        coeff = self._scaled_ratio(waste, capacity)
                        penalty_terms.append(coeff * is_present)
                room_usage_counts.setdefault(r_id, []).append(is_present)

        return penalty_terms, room_usage_counts, total_activities

    def _add_room_balance(self, room_usage_counts, total_activities) -> list:
        """ลดความต่างจำนวนครั้งที่ใช้ห้อง (max − min + sum of absolute deviations)

        Max-Min จัดการห้องสุดขอบ (ห้องที่ใช้มากสุด/น้อยสุด)
        Deviation จัดการทุกห้องให้ใกล้ค่าเฉลี่ย

        ส่งออก 2 terms เพื่อรักษา scale ให้สมดุลกับ soft constraints อื่น:
          [0] max_usage - min_usage   (range)
          [1] sum(|usage_i - target|) (total deviation — รวมเป็น 1 ตัว)
        """
        if not self._rooms or total_activities <= 0:
            return []

        num_rooms = len(self._rooms)
        target = total_activities // num_rooms

        max_usage = self.model.NewIntVar(0, total_activities, "max_room_usage")
        min_usage = self.model.NewIntVar(0, total_activities, "min_room_usage")

        abs_diffs = []

        for r in self._rooms:
            r_id = r["id"]
            usage_list = room_usage_counts.get(r_id, [])
            if usage_list:
                usage = self.model.NewIntVar(0, total_activities, f"room_usage_{r_id}")
                self.model.Add(usage == sum(usage_list))
                self.model.Add(max_usage >= usage)
                self.model.Add(min_usage <= usage)

                diff = self.model.NewIntVar(-total_activities, total_activities,
                                           f"room_dev_{r_id}")
                abs_diff = self.model.NewIntVar(0, total_activities,
                                               f"room_abs_dev_{r_id}")
                self.model.Add(diff == usage - target)
                self.model.AddAbsEquality(abs_diff, diff)
                abs_diffs.append(abs_diff)

        # รวม deviation ทั้งหมดเป็น 1 IntVar เพื่อไม่ให้จำนวน terms พุ่ง
        max_total_dev = total_activities * num_rooms
        total_dev = self.model.NewIntVar(0, max_total_dev, "room_total_deviation")
        self.model.Add(total_dev == sum(abs_diffs))

        return [max_usage - min_usage, total_dev]

    def _add_day_balance_and_compactness(self) -> list:
        """กระจายตารางให้สมดุลทั้งสัปดาห์ + กระชับในแต่ละวัน

        Returns list where:
          [0]   = day balance term   (max − min activities per day)
          [1..] = per-day span terms (compactness, one per day)

        S4 (day_balance) and S5 (day_compact) measure different things and
        are NOT redundant:
          - S4: inter-day balance — don't pile all courses on one day
          - S5: intra-day compactness — don't leave huge gaps within a day
        They can pull in opposite directions; weights govern the trade-off.
        """
        if not self._time_slots or not self._days:
            return []
        num_days = len(self._days)
        max_acts = len(self._courses) * 2
        tuples = self._slot_day_tuples()

        day_counts = [
            self.model.NewIntVar(0, max_acts, f"day_count_{d}") for d in self._days
        ]
        day_bools = [[] for _ in self._days]

        for _, act_id, act in self._iter_activities():
            day_var = self.model.NewIntVar(0, num_days - 1, f"day_{act_id}")
            self.model.AddAllowedAssignments([act["start"], day_var], tuples)
            for d_idx in range(num_days):
                b = self.model.NewBoolVar(f"act_{act_id}_is_day_{d_idx}")
                self.model.Add(day_var == d_idx).OnlyEnforceIf(b)
                self.model.Add(day_var != d_idx).OnlyEnforceIf(b.Not())
                day_bools[d_idx].append((b, act))

        for d_idx in range(num_days):
            if day_bools[d_idx]:
                self.model.Add(day_counts[d_idx] == sum(b for b, _ in day_bools[d_idx]))
            else:
                self.model.Add(day_counts[d_idx] == 0)

        max_day = self.model.NewIntVar(0, max_acts, "max_day_usage")
        min_day = self.model.NewIntVar(0, max_acts, "min_day_usage")
        for d_idx in range(num_days):
            self.model.Add(max_day >= day_counts[d_idx])
            self.model.Add(min_day <= day_counts[d_idx])

        terms = [max_day - min_day]  # index 0: balance

        if self._horizon > 0:
            for d_idx, d in enumerate(self._days):
                bools_acts = day_bools[d_idx]
                if not bools_acts:
                    continue
                span = self._compute_span(f"day_{d}", bools_acts)
                if span is not None:
                    terms.append(span)

        return terms

    def _add_same_room_consistency(self) -> list:
        """รายวิชาเดียวกัน + ประเภทเดียวกัน ควรใช้ห้องเดียวกัน

        Returns list of extra_rooms IntVars (= rooms_used − 1 per group).
        """
        subject_groups = {}
        for c, _, act in self._iter_room_activities():
            code = self._course_field(c, COL_COURSE_CODE)
            if not code:
                continue
            key = (code, act.get("type"))
            subject_groups.setdefault(key, []).append(act)

        terms = []
        for (code, act_type), acts in subject_groups.items():
            if len(acts) <= 1:
                continue
            used_rooms = []
            for r in self._rooms:
                r_id = r["id"]
                bools = [a["rooms"][r_id]["is_present"] for a in acts if r_id in a["rooms"]]
                if not bools:
                    continue
                used = self.model.NewBoolVar(f"used_{code}_{act_type}_{r_id}")
                self.model.AddMaxEquality(used, bools)
                used_rooms.append(used)
            if used_rooms:
                extra = self.model.NewIntVar(
                    0, len(self._rooms), f"extra_rooms_{code}_{act_type}"
                )
                self.model.Add(extra == sum(used_rooms) - 1)
                terms.append(extra)
        return terms

    # =====================================================================
    #  Generic Span Helper
    # =====================================================================

    def _compute_span(self, prefix: str, bools_acts: list) -> object | None:
        """Compute max_end − min_start for activities active in bools_acts.

        Returns a span IntVar, or None if bools_acts is empty.
        `prefix` must be unique across all calls to avoid variable name conflicts.

        Used by both _add_day_balance_and_compactness (day compactness S5)
        and _add_teacher_idle_time.
        """
        if not bools_acts:
            return None
        horizon = self._horizon
        start_if_list = []
        end_if_list = []

        for b, act in bools_acts:
            iname = act["interval"].Name()
            start_if = self.model.NewIntVar(0, horizon, f"si_{prefix}_{iname}")
            end_if = self.model.NewIntVar(0, horizon, f"ei_{prefix}_{iname}")
            self.model.Add(start_if == act["start"]).OnlyEnforceIf(b)
            self.model.Add(start_if == horizon).OnlyEnforceIf(b.Not())
            self.model.Add(end_if == act["end"]).OnlyEnforceIf(b)
            self.model.Add(end_if == 0).OnlyEnforceIf(b.Not())
            start_if_list.append(start_if)
            end_if_list.append(end_if)

        has_acts = self.model.NewBoolVar(f"has_{prefix}")
        self.model.Add(sum(b for b, _ in bools_acts) >= 1).OnlyEnforceIf(has_acts)
        self.model.Add(sum(b for b, _ in bools_acts) == 0).OnlyEnforceIf(has_acts.Not())

        start_dummy = self.model.NewIntVar(0, horizon, f"sd_{prefix}")
        self.model.Add(start_dummy == horizon).OnlyEnforceIf(has_acts)
        self.model.Add(start_dummy == 0).OnlyEnforceIf(has_acts.Not())
        start_if_list.append(start_dummy)

        min_start = self.model.NewIntVar(0, horizon, f"ms_{prefix}")
        max_end = self.model.NewIntVar(0, horizon, f"me_{prefix}")
        self.model.AddMinEquality(min_start, start_if_list)
        self.model.AddMaxEquality(max_end, end_if_list)

        span = self.model.NewIntVar(0, horizon, f"span_{prefix}")
        self.model.Add(span == max_end - min_start)
        return span

    # =====================================================================
    #  Utility Methods
    # =====================================================================

    def _to_int(self, value):
        if value is None:
            return 0
        try:
            return int(str(value).strip())
        except ValueError:
            digits = "".join(c for c in str(value) if c.isdigit())
            return int(digits) if digits else 0

    def _scaled_ratio(self, numerator, denominator):
        if denominator <= 0:
            return 0
        scale = max(1, int(self.config.capacity_penalty_scale))
        return max(1, int(round((numerator / denominator) * scale)))

    def _assumption(self, name, detail=None):
        if not self.use_assumptions:
            return None
        key = name
        if detail:
            detail_tag = "_".join(
                f"{k}:{str(v)}" for k, v in detail.items() if v is not None
            )
            key = f"{name}__{detail_tag}"
        if key in self.assumptions:
            return self.assumptions[key]
        a = self.model.NewBoolVar(f"assump_{key}")
        self.assumptions[key] = a
        if detail:
            self.assumption_details[a.Name()] = {"type": name, **detail}
        return a

    def _apply_enforcement(self, ct, *literals):
        """Apply OnlyEnforceIf, skipping None literals (disabled assumptions)."""
        active = [lit for lit in literals if lit is not None]
        if active:
            ct.OnlyEnforceIf(*active)
        return ct
