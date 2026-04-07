export type Role = "ADMIN" | "USER";

export interface Room {
  id: string;
  building_name: string;
  building: string;
  room_no: string;
  capacity: number;
}

export interface CourseActivity {
  activity_id: string;
  course_id: string;
  canonical_id: string; // Groups rows that are the same physical class
  subject_code: string;
  department: string | null;
  program: string | null;
  section: string;
  year: string;
  name_eng: string;
  type: string; // "L" or "P"
  lps: string; // e.g. "3-0-6"
  credit: number; // total credits (L+P+S)
  subject_group: string | null;
  enrollment: number;
  pair_group: string; // กลุ่มจับคู่
  teacher: string;
}

export interface User {
  id: string;
  email: string;
  title: string | null;
  first_name: string;
  last_name: string;
  department: string | null;
  program: string | null;
  role: Role;
  avatar_url: string | null;
  created_at: string;
}

export type ScheduleStatus = "PROCESSING" | "COMPLETE" | "FAILED";
export type ScheduleResult = "FEASIBLE" | "INFEASIBLE" | "UNKNOWN";

export type SolverStatus =
  | "OPTIMAL"
  | "FEASIBLE"
  | "INFEASIBLE"
  | "MODEL_INVALID"
  | "UNKNOWN"
  | "ERROR";

export interface Schedule {
  id: string;
  name: string;
  status: ScheduleStatus;
  result: ScheduleResult;
  solver_status: SolverStatus | null;
  objective: string | null;
  gap_percentage: number | null;
  department: string | null;
  published: boolean;
  started_at: string | null;
  completed_at: string | null;
  solve_time_seconds: number | null;
  error_message: string | null;
  created_at: string;
  created_by_id: string;
  created_by_name: string | null;
}

export interface ScheduleEntry {
  id: string;
  course_id: string;
  section: number;
  year: string | null;
  type: string;
  credit: number | null;
  lps: string | null;
  subject_group: string | null;
  pair_group: string | null;
  subject_name_eng: string;
  teacher_name: string;
  department: string;
  program: string | null;
  day: string;
  time: string;
  building: string;
  room: string;
}

export interface ScheduleDetail extends Schedule {
  entries: ScheduleEntry[];
}
