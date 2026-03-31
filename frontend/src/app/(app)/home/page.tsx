"use client";

import { ChevronDown, ChevronUp, FileSpreadsheet, Home } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import Navbar from "@/components/navbar";
import { useAuthStore } from "@/store/auth";

const ADMIN_STEPS = [
  {
    step: "01",
    title: "Import Rooms",
    description:
      "Go to Room Management and upload your Room CSV file. The system will store all available classrooms and labs in the database.",
    href: "/rooms",
    cta: "Manage Rooms",
  },
  {
    step: "02",
    title: "Upload Course Data",
    description:
      "On the Timetable page, upload your course CSV file. The system will instantly parse every lecture and lab activity from the file.",
    href: "/timetable",
    cta: "Go to Timetable",
  },
  {
    step: "03",
    title: "Review & Lock Rooms",
    description:
      "Inspect each parsed activity. You can lock a specific room for any activity — useful for labs that must be held in a fixed room.",
    href: "/timetable",
    cta: "Go to Timetable",
  },
  {
    step: "04",
    title: "Run the Solver",
    description:
      "Click Start Solver. Google OR-Tools CP-SAT automatically generates a conflict-free timetable in the background.",
    href: "/history",
    cta: "View History",
  },
  {
    step: "05",
    title: "Publish the Result",
    description:
      "Once the solver finishes, review the generated schedule. Publish it to make it visible to all users.",
    href: "/history",
    cta: "View History",
  },
];

const USER_STEPS = [
  {
    step: "01",
    title: "Wait for a Published Schedule",
    description:
      "The admin generates and publishes timetables using the scheduling system. You will be notified once a schedule is available.",
  },
  {
    step: "02",
    title: "Browse Timetable Results",
    description:
      "Head to Timetable Results to see all published schedules. Click any entry to view the full class timetable.",
    href: "/history",
    cta: "View Timetables",
  },
];

// ─── Course format data ───────────────────────────────────────────────────────

const COURSE_REQUIRED_COLS = [
  { name: "ภาควิชา", desc: "Department name (e.g. ชีววิทยา)" },
  { name: "หลักสูตร", desc: "Program name (e.g. เทคโนโลยีชีวภาพอุตสาหกรรม)" },
  { name: "ชั้นปี", desc: "Student year (e.g. 1, 2, 3)" },
  { name: "กลุ่มวิชา", desc: "Subject group (e.g. บังคับ, เลือก)" },
  { name: "รหัสวิชา", desc: "Course code (e.g. 05016204)" },
  { name: "ชื่อวิชาภาษาอังกฤษ", desc: "Subject name in English" },
  { name: "หน่วยกิต", desc: "Total credit hours (e.g. 3)" },
  { name: "L-P-S", desc: "Lecture-Practice-Study hours (e.g. 3-0-6)" },
  { name: "ประเภท", desc: "Type: Lecture or Lab (ทฤษฎี or ปฏิบัติ)" },
  { name: "กลุ่มเรียน", desc: "Section number (e.g. 1, 2)" },
  { name: "กลุ่มจับคู่", desc: "Paired section for lecture↔lab linking" },
  { name: "อาจารย์ผู้สอน", desc: "Teacher name(s), comma-separated, each followed by department in parentheses" },
  { name: "ลง", desc: "Enrollment count" },
];

const COURSE_EXAMPLE = [
  {
    ภาควิชา: "ชีววิทยา",
    หลักสูตร: "เทคโนโลยีชีวภาพอุตสาหกรรม",
    ชั้นปี: "1",
    รหัสวิชา: "05016204",
    ชื่อวิชาภาษาอังกฤษ: "CALCULUS FOR SCIENTIST 1",
    หน่วยกิต: "3",
    "L-P-S": "3-0-6",
    กลุ่มเรียน: "1",
    ประเภท: "ทฤษฎี",
    กลุ่มจับคู่: "3",
    อาจารย์ผู้สอน: "ผศ. ดร. จินดา (คณิตศาสตร์)",
    ลง: "70",
    กลุ่มวิชา: "บังคับ",
  },
  {
    ภาควิชา: "วิทยาการคอมพิวเตอร์",
    หลักสูตร: "วิศวกรรมคอมพิวเตอร์",
    ชั้นปี: "2",
    รหัสวิชา: "05506003",
    ชื่อวิชาภาษาอังกฤษ: "COMPUTER PROGRAMMING",
    หน่วยกิต: "3",
    "L-P-S": "2-2-5",
    กลุ่มเรียน: "1",
    ประเภท: "ปฏิบัติ",
    กลุ่มจับคู่: "4",
    อาจารย์ผู้สอน: "ดร. อรรถสิทธิ์ (วิศวกรรมคอมพิวเตอร์)",
    ลง: "45",
    กลุ่มวิชา: "เลือก",
  },
];

// ─── Room format data ────────────────────────────────────────────────────────

const ROOM_REQUIRED_COLS = [
  { name: "ชื่ออาคาร", desc: "Full building name (e.g. พระจอมเกล้า ฯ)" },
  { name: "อาคาร", desc: "Building code used as ID (e.g. SC08)" },
  { name: "ห้อง", desc: "Room number (e.g. 201, 601/3)" },
  { name: "จำนวนที่นั่ง", desc: "Seating capacity (integer)" },
];

const ROOM_EXAMPLE = [
  {
    ชื่ออาคาร: "พระจอมเกล้า ฯ",
    อาคาร: "SC08",
    ห้อง: "201",
    จำนวนที่นั่ง: "240",
  },
  {
    ชื่ออาคาร: "พระจอมเกล้า ฯ",
    อาคาร: "SC08",
    ห้อง: "202/1",
    จำนวนที่นั่ง: "220",
  },
  {
    ชื่ออาคาร: "วิทยาศาสตร์",
    อาคาร: "SC04",
    ห้อง: "601/3",
    จำนวนที่นั่ง: "40",
  },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

function ColBadge({ name, required }: { name: string; required: boolean }) {
  return (
    <span
      className={
        required
          ? "inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-medium bg-orange-50 text-primary-600 border border-orange-200"
          : "inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-medium bg-gray-100 text-gray-500 border border-gray-200"
      }
    >
      {name}
    </span>
  );
}

function ColTable({
  cols,
  required,
}: {
  cols: { name: string; desc: string }[];
  required: boolean;
}) {
  return (
    <div className="space-y-1.5">
      {cols.map((c) => (
        <div key={c.name} className="flex items-start gap-2">
          <ColBadge name={c.name} required={required} />
          <span className="text-xs text-gray-500 leading-relaxed pt-px">
            {c.desc}
          </span>
        </div>
      ))}
    </div>
  );
}

function MiniTable({
  rows,
  cols,
}: {
  rows: Record<string, string>[];
  cols: string[];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-gray-50 border-b border-gray-200">
            {cols.map((c) => (
              <th
                key={c}
                className="px-3 py-2 text-center font-semibold text-gray-600 whitespace-nowrap font-mono"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((row, i) => (
            <tr key={i} className="hover:bg-gray-50">
              {cols.map((c) => (
                <td
                  key={c}
                  className="px-3 py-2 text-center text-gray-700 whitespace-nowrap font-mono"
                >
                  {row[c] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FormatCard({
  icon,
  title,
  subtitle,
  requiredCols,
  optionalCols,
  exampleRows,
  exampleCols,
  validationNotes,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  requiredCols: { name: string; desc: string }[];
  optionalCols?: { name: string; desc: string }[];
  exampleRows: Record<string, string>[];
  exampleCols: string[];
  validationNotes: string[];
}) {
  const [open, setOpen] = useState(true);

  return (
    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
      {/* Card header */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-5 py-4 bg-gray-50 border-b border-gray-200 hover:bg-gray-100 transition-colors text-left"
      >
        <span className="text-primary-500">{icon}</span>
        <div className="flex-1 min-w-0">
          <span className="font-semibold text-gray-800 text-sm">{title}</span>
          <span className="ml-2 text-xs text-gray-400">{subtitle}</span>
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-gray-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-5 py-5 space-y-5">
          {/* Required columns */}
          <div>
            <p className="text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2.5">
              Required Columns
            </p>
            <ColTable cols={requiredCols} required={true} />
          </div>

          {/* Optional columns */}
          {optionalCols && optionalCols.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2.5">
                Optional Columns
              </p>
              <ColTable cols={optionalCols} required={false} />
            </div>
          )}

          {/* Example table */}
          <div>
            <p className="text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2.5">
              Example
            </p>
            <MiniTable rows={exampleRows} cols={exampleCols} />
          </div>

          {/* Validation notes */}
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3">
            <p className="text-xs font-semibold text-amber-700 mb-1.5">
              Validation Rules
            </p>
            <ul className="space-y-1">
              {validationNotes.map((note, i) => (
                <li
                  key={i}
                  className="text-xs text-amber-700 flex items-start gap-1.5"
                >
                  <span className="mt-px shrink-0">•</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function HomePage() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";
  const steps = isAdmin ? ADMIN_STEPS : USER_STEPS;

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <Navbar active="home" />

      <main className="flex-1 px-6 py-14 max-w-4xl mx-auto w-full">
        {/* Hero */}
        <div className="text-center mb-14">
          <h1 className="text-4xl font-extrabold text-gray-900 leading-tight mb-4">
            Classroom Scheduling Web Application <br/>Based on Google OR-Tools
          </h1>
          <p className="text-gray-500 text-base max-w-2xl mx-auto leading-relaxed">
            A web-based scheduling tool that uses{" "}
            <span className="font-semibold text-gray-700">
              Google OR-Tools CP-SAT
            </span>{" "}
            to automatically generate academic timetables. It assigns courses to
            rooms and time slots while satisfying constraints such as teacher
            availability, room capacity, and curriculum requirements — producing
            a conflict-free schedule without manual effort.
          </p>
          <Link
            href={isAdmin ? "/timetable" : "/history"}
            className="btn-primary inline-block px-10 mt-7"
          >
            Get Started
          </Link>
        </div>

        {/* Steps */}
        <div className="mb-10">
          <h2 className="text-lg font-bold text-gray-800 mb-6">
            {isAdmin
              ? "How to generate a timetable"
              : "How to view your timetable"}
          </h2>

          <div className="space-y-4">
            {steps.map((s) => (
              <div
                key={s.step}
                className="flex gap-5 p-5 rounded-xl border border-gray-100 bg-gray-50 hover:bg-orange-50 hover:border-primary-200 transition-colors"
              >
                <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary-500 text-white flex items-center justify-center text-sm font-bold">
                  {s.step}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-gray-800 mb-1">{s.title}</p>
                  <p className="text-sm text-gray-500 leading-relaxed">
                    {s.description}
                  </p>
                </div>
                {"cta" in s && s.href && (
                  <div className="flex-shrink-0 flex items-center">
                    <Link
                      href={s.href}
                      className="text-xs font-semibold text-primary-500 hover:text-primary-600 whitespace-nowrap"
                    >
                      {s.cta} →
                    </Link>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Import Format Guide — Admin only */}
        {isAdmin && (
          <div>
            <div className="flex items-center gap-2 mb-2">
              <FileSpreadsheet className="w-5 h-5 text-primary-500" />
              <h2 className="text-lg font-bold text-gray-800">
                Import Format Guide
              </h2>
            </div>
            <p className="text-sm text-gray-500 mb-6 leading-relaxed">
              Make sure your files use the correct column names before
              uploading. The system validates column names on upload and will
              show a clear error if any required column is missing or
              incorrectly named.
            </p>

            <div className="grid grid-cols-1 gap-5">
              {/* Course Data card */}
              <FormatCard
                icon={<FileSpreadsheet className="w-4 h-4" />}
                title="Course Data File"
                subtitle=".csv / .xlsx · uploaded on the Timetable page"
                requiredCols={COURSE_REQUIRED_COLS}
                exampleRows={COURSE_EXAMPLE}
                exampleCols={[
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
                ]}
                validationNotes={[
                  "Column names are case-sensitive and must match exactly (Thai characters included).",
                  "อาจารย์ผู้สอน: multiple teachers should be comma-separated, e.g. ดร.ชาย (CS), อ.หญิง (CS).",
                  "L-P-S: must follow the format digit-digit-digit, e.g. 2-1-3. Alternatively, use separate columns L, P, S.",
                  "ลง (Enrollment): accepted alternatives are จำนวนนักศึกษา, จำนวน นศ., จำนวน, Enrollment, Students.",
                  "ประเภท (Type): accepted values are ทฤษฎี / Lecture / L (for lecture) and ปฏิบัติ / Lab / P (for lab). If omitted, the system infers from กลุ่มจับคู่.",
                  "Rows with missing รหัสวิชา or กลุ่มเรียน are skipped automatically.",
                ]}
              />

              {/* Room Data card */}
              <FormatCard
                icon={<Home className="w-4 h-4" />}
                title="Room Data File"
                subtitle=".csv / .xlsx · uploaded on the Room Management page"
                requiredCols={ROOM_REQUIRED_COLS}
                exampleRows={ROOM_EXAMPLE}
                exampleCols={["ชื่ออาคาร", "อาคาร", "ห้อง", "จำนวนที่นั่ง"]}
                validationNotes={[
                  "All four columns are required. Upload will be rejected if any are missing.",
                  "อาคาร (building code) + ห้อง (room number) together form a unique room ID (e.g. SC08_201). Duplicate rows are automatically upserted.",
                  "จำนวนที่นั่ง must be a whole number. Non-numeric values default to 0.",
                  "Rows with empty อาคาร or ห้อง are skipped.",
                  "File encoding: UTF-8 (with or without BOM) and TIS-620 are both supported for CSV.",
                ]}
              />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
