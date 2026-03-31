from ortools.sat.python import cp_model
from .config import ConfigSingleton


class TimetableSolver:
    def __init__(self, model, all_vars, data, config=None):
        self.model = model
        self.all_vars = all_vars  # Structure ใหม่
        self.data = data
        self.config = config or ConfigSingleton.get()
        self.solver = cp_model.CpSolver()
        self.last_status = -1
        self.last_solution_rows: list[dict] = []

    def solve(self):
        # ตั้งค่า Solver
        self.solver.parameters.max_time_in_seconds = self.config.max_time_in_seconds
        self.solver.parameters.log_search_progress = self.config.log_search_progress
        self.solver.parameters.relative_gap_limit = self.config.relative_gap_limit

        # เพิ่มจำนวน Thread เพื่อช่วยประมวลผล (ถ้าเครื่องมีหลาย Core)
        self.solver.parameters.num_search_workers = self.config.num_search_workers

        print("--- Solving Model ---")
        status = self.solver.Solve(self.model)
        self.last_status = status

        self.analyze_status(status)

        breakdown: dict = {}
        if status == cp_model.OPTIMAL or status == cp_model.FEASIBLE:
            self.export_solution()
            breakdown = self.compute_objective_breakdown()
            if breakdown:
                self._print_breakdown(breakdown)
        elif status == cp_model.INFEASIBLE:
            self.report_infeasibility()

    def compute_objective_breakdown(self) -> dict:
        """Return per-category penalty values after a successful solve.

        Returns a dict keyed by constraint category, e.g.:
          {
            "over_capacity":  {"raw": 5,  "weight": 120, "contribution": 600},
            "room_balance":   {"raw": 3,  "weight": 80,  "contribution": 240},
            ...
            "__total__":      840,
          }
        Returns {} if no penalty_groups were recorded or solver has no solution.
        """
        groups = self.data.get("penalty_groups", {})
        if not groups:
            return {}
        breakdown: dict = {}
        for name, (var, weight) in groups.items():
            try:
                raw = self.solver.Value(var)
            except Exception:
                raw = 0
            breakdown[name] = {
                "raw": raw,
                "weight": weight,
                "contribution": raw * weight,
            }
        breakdown["__total__"] = sum(
            v["contribution"] for v in breakdown.values() if isinstance(v, dict)
        )
        return breakdown

    def _print_breakdown(self, breakdown: dict):
        print("\n--- Objective Breakdown ---")
        rows = {k: v for k, v in breakdown.items() if k != "__total__"}
        max_name = max((len(k) for k in rows), default=10)
        for name, info in sorted(rows.items(), key=lambda x: -x[1]["contribution"]):
            bar = "█" * min(int(info["contribution"] / max(breakdown["__total__"], 1) * 30), 30)
            print(f"  {name:<{max_name}}  raw={info['raw']:>6}  w={info['weight']:>4}  "
                  f"contrib={info['contribution']:>8}  {bar}")
        print(f"  {'TOTAL':<{max_name}}  {breakdown['__total__']:>22}")

    def analyze_status(self, status):
        print("\n--- Solver Status ---")
        status_map = {
            cp_model.OPTIMAL: "OPTIMAL",
            cp_model.FEASIBLE: "FEASIBLE",
            cp_model.INFEASIBLE: "INFEASIBLE",
            cp_model.MODEL_INVALID: "MODEL_INVALID",
            cp_model.UNKNOWN: "UNKNOWN",
        }
        print(f"Status: {status_map.get(status, 'UNKNOWN')}")
        print(f"Conflicts: {self.solver.NumConflicts()}")
        print(f"Wall Time: {self.solver.WallTime()} s")

    def export_solution(self):
        print("\n--- Exporting Solution ---")
        results = []

        courses = self.data["courses"]
        rooms = self.data["rooms"]
        time_slots = self.data.get("time_slots", [])

        for c in courses:
            c_id = c["id"]
            activities = self.all_vars[c_id]["activities"]
            for act_id, act in activities.items():
                start_slot = self.solver.Value(act["start"])
                duration = act["duration"]
                needs_room = act.get("needs_room", True)

                # Find assigned room (only for activities that need rooms)
                assigned_room = "Unassigned"
                assigned_room_capacity = ""
                if needs_room:
                    for r in rooms:
                        r_id = r["id"]
                        if r_id not in act["rooms"]:
                            continue
                        if self.solver.Value(act["rooms"][r_id]["is_present"]) == 1:
                            assigned_room = r_id
                            assigned_room_capacity = r.get("จำนวนที่นั่ง", "")
                            break
                else:
                    assigned_room = "TimeOnly"
                    assigned_room_capacity = ""

                building = "-"
                room_no = "-"
                if assigned_room not in {"", "Unassigned", "TimeOnly"}:
                    if "_" in assigned_room:
                        building, room_no = assigned_room.split("_", 1)
                    else:
                        room_no = assigned_room

                start_label = (
                    time_slots[start_slot]["label"]
                    if time_slots and start_slot < len(time_slots)
                    else start_slot
                )
                end_slot = start_slot + duration

                time_label = start_label
                if time_slots and start_slot < len(time_slots):
                    day = time_slots[start_slot]["day"]
                    start_min = time_slots[start_slot]["start_min"]
                    slot_minutes = self.data.get("time_config", {}).get(
                        "slot_minutes", 30
                    )
                    end_min = start_min + duration * slot_minutes
                    time_label = f"{day} {self._minutes_to_time(start_min)}-{self._minutes_to_time(end_min)}"

                # L-P-S string
                l_h = c.get("l_hours", 0) or 0
                p_h = c.get("p_hours", 0) or 0
                s_h = c.get("s_hours", 0) or 0
                lps = f"{l_h}-{p_h}-{s_h}"

                results.append(
                    {
                        "Department": c.get("ภาควิชา", c.get("Department", "")),
                        "Program": c.get("หลักสูตร", c.get("Program", c.get("สาขา", ""))),
                        "Year": c.get("ชั้นปี", ""),
                        "Course_ID": c_id,
                        "Activity_ID": act_id,
                        "Activity_Type": act.get("type", ""),
                        "Course_Name": c.get("ชื่อวิชาภาษาอังกฤษ", c.get("name", "")),
                        "Credit": c.get("หน่วยกิต", ""),
                        "L-P-S": lps,
                        "Subject_Group": c.get("กลุ่มวิชา", ""),
                        "Group": c.get("กลุ่มเรียน", ""),
                        "Pair_Group": c.get("กลุ่มจับคู่", ""),
                        "Enrollment": c.get("ลง", ""),
                        "Room_ID": assigned_room,
                        "Building": building,
                        "Room": room_no,
                        "Room_Capacity": assigned_room_capacity,
                        "Start_Slot": start_slot,
                        "End_Slot": end_slot,
                        "Time_Label": time_label,
                        "Teacher": ", ".join(c.get("teacher_list", [])),
                    }
                )

        self.last_solution_rows = results
        print(f"Solution has {len(results)} entries." if results else "No results generated.")

    def report_infeasibility(self):
        """
        Placeholder สำหรับการวิเคราะห์สาเหตุที่ทำให้ INFEASIBLE
        TODO: เพิ่มตัวแปรอธิบาย (assumptions) หรือ conflict refiner ในอนาคต
        """
        print("\n--- Infeasibility Report ---")
        print("Model is INFEASIBLE.")
        core = self.solver.SufficientAssumptionsForInfeasibility()
        if core:
            print("Unsat Core Assumptions:")
            # core may be list of int (literal indices) or BoolVar objects
            names = []
            for v in core:
                if hasattr(v, "Name"):
                    names.append(v.Name())
                else:
                    # v is an integer literal index — resolve via proto
                    var_idx = v if v >= 0 else -(v + 1)
                    try:
                        names.append(self.model.Proto().variables[var_idx].name or f"lit_{v}")
                    except (IndexError, AttributeError):
                        names.append(f"lit_{v}")
            print(", ".join(names))

            details = self.data.get("assumption_details", {})
            if details:
                print("\n[Unsat Core Details]")
                for n in names:
                    if n in details:
                        print(f"- {n}: {details[n]}")
        else:
            print("No unsat core available.")

    def _minutes_to_time(self, minutes):
        h = minutes // 60
        m = minutes % 60
        return f"{h:02d}:{m:02d}"

