from ortools.sat.python import cp_model
from .constraints import Constraints


class TimetableModel:
    def __init__(self, data, config=None, objective: str | None = None):
        self.data = data
        self.config = config
        self.objective = objective
        self.model = cp_model.CpModel()

        # all_vars จะเปลี่ยนโครงสร้างเป็น Dictionary ที่ซับซ้อนขึ้นแต่มีประสิทธิภาพสูง
        self.all_vars = {}

    def create_variables(self):
        print("Creating Variables (Interval-based)...")

        courses = self.data["courses"]
        rooms = self.data["rooms"]
        time_slots = self.data.get("time_slots", [])

        # Time-only activity IDs (need time slot but no room)
        time_only_ids: set[str] = set()
        if self.config:
            time_only_ids = getattr(self.config, "time_only_activity_ids", set()) or set()

        # จำนวนคาบทั้งหมด (Time Slots)
        horizon = len(time_slots) if time_slots else 50
        slot_minutes = self.data.get("time_config", {}).get("slot_minutes", 30)

        # Precompute valid start slots for each duration
        valid_starts_cache = {}
        if time_slots:
            for c in courses:
                for comp in c.get("components", []):
                    duration = comp.get("duration_slots", 1)
                    if duration in valid_starts_cache:
                        continue
                    valid_starts = []
                    for i in range(0, len(time_slots) - duration + 1):
                        ok = True
                        base_day = time_slots[i]["day"]
                        for k in range(duration - 1):
                            a = time_slots[i + k]
                            b = time_slots[i + k + 1]
                            if a["day"] != base_day or b["day"] != base_day:
                                ok = False
                                break
                            if b["start_min"] != a["end_min"]:
                                ok = False
                                break
                        if ok:
                            valid_starts.append(i)
                    valid_starts_cache[duration] = valid_starts

        for c in courses:
            c_id = c["id"]
            components = c.get("components", [])

            self.all_vars[c_id] = {
                "course_id": c_id,
                "activities": {},
            }

            for comp in components:
                act_id = comp["id"]
                duration = comp.get("duration_slots", 1)
                needs_room = act_id not in time_only_ids

                # 1. Start Time variable
                if time_slots and duration in valid_starts_cache:
                    valid = valid_starts_cache.get(duration, [])
                    if valid:
                        start_var = self.model.NewIntVarFromDomain(
                            cp_model.Domain.FromValues(valid),
                            f"start_{act_id}",
                        )
                    else:
                        start_var = self.model.NewIntVar(
                            0, horizon - duration, f"start_{act_id}"
                        )
                else:
                    start_var = self.model.NewIntVar(
                        0, horizon - duration, f"start_{act_id}"
                    )
                end_var = self.model.NewIntVar(0, horizon, f"end_{act_id}")

                # Main interval (used for teacher no-overlap etc.)
                main_interval = self.model.NewIntervalVar(
                    start_var, duration, end_var, f"interval_{act_id}"
                )

                self.all_vars[c_id]["activities"][act_id] = {
                    "start": start_var,
                    "end": end_var,
                    "interval": main_interval,
                    "duration": duration,
                    "type": comp.get("type"),
                    "needs_room": needs_room,
                    "rooms": {},
                }

                # 2. Room assignment variables — only if needs_room
                #    Pre-filter: skip rooms whose capacity < enrollment / 1.1
                #    (allow up to 10% overflow). Reduces variable count significantly.
                #    Safety: if ALL rooms are filtered out (e.g. merged VirtualSection
                #    enrollment exceeds every room), fall back to using all rooms so the
                #    solver can still assign a room (over-capacity handled as soft penalty).
                if needs_room:
                    for r in rooms:
                        r_id = r["id"]

                        is_in_room = self.model.NewBoolVar(f"pres_{act_id}_{r_id}")
                        opt_interval = self.model.NewOptionalIntervalVar(
                            start_var,
                            duration,
                            end_var,
                            is_in_room,
                            f"opt_interval_{act_id}_{r_id}",
                        )
                        self.all_vars[c_id]["activities"][act_id]["rooms"][r_id] = {
                            "is_present": is_in_room,
                            "opt_interval": opt_interval,
                        }

        time_only_count = sum(
            1 for c in courses
            for comp in c.get("components", [])
            if comp["id"] in time_only_ids
        )
        print(f"Created variables for {len(courses)} courses "
              f"({time_only_count} time-only activities).")

    def build_model(self, locked_rooms=None, include_soft=True, use_assumptions=True):
        self.create_variables()

        constraints_manager = Constraints(
            self.model, self.all_vars, self.data,
            config=self.config, locked_rooms=locked_rooms,
        )
        constraints_manager.add_hard_constraints(use_assumptions=use_assumptions)
        if include_soft:
            constraints_manager.add_soft_constraints(objective=self.objective)

        return self.model, self.all_vars
