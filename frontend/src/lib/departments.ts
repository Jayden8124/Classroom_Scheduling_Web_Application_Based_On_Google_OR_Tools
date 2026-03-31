/**
 * Department → Program mapping for Faculty of Science, KMITL.
 *
 * `value` is the Thai program name stored in the DB and used to match against
 * teacher-department names in generated schedules (e.g. "อ.ดร. สมชาย (วิทยาการคอมพิวเตอร์)").
 */

export interface ProgramOption {
  /** English name shown in dropdowns */
  label: string;
  /** Thai name stored in DB — used for timetable matching */
  value: string;
}

export const DEPARTMENT_PROGRAMS: Record<string, ProgramOption[]> = {
  "Computer Science": [
    { label: "Computer Science", value: "วิทยาการคอมพิวเตอร์" },
  ],
  "Biology": [
    { label: "Industrial Biotechnology", value: "เทคโนโลยีชีวภาพอุตสาหกรรม" },
    { label: "Industrial Microbiology", value: "จุลชีววิทยาอุตสาหกรรม" },
  ],
  "Chemistry": [
    { label: "Chemical Engineering and Industry", value: "เคมีวิศวกรรมและอุตสาหกรรม" },
    { label: "Industrial Chemistry", value: "เคมีอุตสาหกรรม" },
    { label: "Environmental Technology and Sustainable Management", value: "เทคโนโลยีสิ่งแวดล้อมและการจัดการอย่างยั่งยืน" },
  ],
  "Mathematics": [
    { label: "Applied Mathematics", value: "คณิตศาสตร์ประยุกต์" },
  ],
  "Statistics": [
    { label: "Applied Statistics and Data Analysis", value: "สถิติประยุกต์และการวิเคราะห์ข้อมูล" },
  ],
  "Physics": [
    { label: "Industrial Physics", value: "ฟิสิกส์อุตสาหกรรม" },
    { label: "Industrial Physics and IoT Systems Engineering", value: "ฟิสิกส์อุตสาหกรรมและวิศวกรรมระบบไอโอทีและสารสนเทศ" },
  ],
};

/** Ordered list of department names (English) */
export const DEPARTMENT_NAMES = Object.keys(DEPARTMENT_PROGRAMS);

/** Special department value that grants ADMIN role */
export const ADMIN_DEPARTMENT = "Registration (Admin)";

/** Academic title / prefix options */
export const ACADEMIC_TITLES = [
  "Prof. Dr.",
  "Assoc. Prof. Dr.",
  "Asst. Prof. Dr.",
  "Prof.",
  "Assoc. Prof.",
  "Asst. Prof.",
  "Dr.",
  "Lect. Dr.",
  "Lect.",
] as const;
