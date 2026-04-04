"use client";

import {
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Download,
  HelpCircle,
  Lock,
  Search,
  Settings2,
  UploadCloud,
  Wand2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import toast from "react-hot-toast";

import Navbar from "@/components/navbar";
import { roomsApi, schedulesApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import { useTimetableDraftStore } from "@/store/timetable";
import type { CourseActivity, Room } from "@/types";

const OBJECTIVES = [
  { label: "Room Balance", value: "room_balance" },
];
const COURSE_REQUIRED_COLS = [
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
];
const PAGE_SIZE = 20;
const TIMETABLE_TABLE_CLASS =
  "w-full min-w-[110rem] table-fixed text-sm text-center";

async function validateCourseCsvHeaders(file: File): Promise<string[]> {
  if (!file.name.toLowerCase().endsWith(".csv")) return [];
  const text = await file.text();
  const firstLine = text.split(/\r?\n/)[0] ?? "";
  const cleaned = firstLine.replace(/^\uFEFF/, "");
  const headers = cleaned.split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return COURSE_REQUIRED_COLS.filter((col) => !headers.includes(col));
}

type SortDir = "asc" | "desc";
type ActivityOption = "" | "time_only" | "standing";

// ─── Sort helper ─────────────────────────────────────────────────────────────
function getSortValue(act: CourseActivity, key: string): string | number {
  switch (key) {
    case "department":
      return act.department || "";
    case "program":
      return act.program || "";
    case "subject_code":
      return act.subject_code;
    case "name_eng":
      return act.name_eng || "";
    case "type":
      return act.type;
    case "year":
      return act.year;
    case "section":
      return act.section;
    case "enrollment":
      return act.enrollment;
    case "credit":
      return act.credit;
    case "subject_group":
      return act.subject_group || "";
    case "pair_group":
      return act.pair_group || "";
    default:
      return "";
  }
}

function applySortFilter(
  list: CourseActivity[],
  text: string,
  typeFilter: string,
  yearFilter: string,
  sortKey: string,
  sortDir: SortDir,
): CourseActivity[] {
  let result = list;
  if (text) {
    const q = text.toLowerCase();
    result = result.filter(
      (a) =>
        (a.department || "").toLowerCase().includes(q) ||
        (a.program || "").toLowerCase().includes(q) ||
        a.subject_code.toLowerCase().includes(q) ||
        (a.name_eng || "").toLowerCase().includes(q) ||
        (a.subject_group || "").toLowerCase().includes(q) ||
        (a.teacher || "").toLowerCase().includes(q),
    );
  }
  if (typeFilter) result = result.filter((a) => a.type === typeFilter);
  if (yearFilter) result = result.filter((a) => a.year === yearFilter);
  if (sortKey) {
    result = [...result].sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      const cmp =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), undefined, { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }
  return result;
}

function exportActivitiesCSV(activities: CourseActivity[], nameHint: string) {
  const headers = [
    "#",
    "Department",
    "Program",
    "Year",
    "Course ID",
    "Subject (English)",
    "Type",
    "Credit",
    "L-P-S",
    "Subject Group",
    "Group",
    "Pair",
    "Enrollment",
    "Teacher",
  ].join(",");
  const rows = activities.map((a, i) =>
    [
      i + 1,
      `"${(a.department || "").replace(/"/g, '""')}"`,
      `"${(a.program || "").replace(/"/g, '""')}"`,
      a.year,
      a.subject_code,
      `"${(a.name_eng || "").replace(/"/g, '""')}"`,
      a.type === "P" ? "Lab" : "Lecture",
      a.credit,
      a.lps,
      `"${(a.subject_group || "").replace(/"/g, '""')}"`,
      a.section,
      a.pair_group || "",
      a.enrollment,
      `"${(a.teacher || "").replace(/"/g, '""')}"`,
    ].join(","),
  );
  const csv = [headers, ...rows].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${nameHint || "activities"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function splitTeacherDisplay(teacherText: string): string[] {
  return String(teacherText || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

const SORT_OPTIONS = [
  { value: "department", label: "Department" },
  { value: "program", label: "Program" },
  { value: "year", label: "Year" },
  { value: "subject_code", label: "Course ID" },
  { value: "name_eng", label: "Subject" },
  { value: "type", label: "Type" },
  { value: "credit", label: "Credit" },
  { value: "subject_group", label: "Subject Group" },
  { value: "section", label: "Group" },
  { value: "enrollment", label: "Enrollment" },
];

function FilterBar({
  text,
  onText,
  type,
  onType,
  year,
  onYear,
  sortKey,
  onSortKey,
  total,
  filtered,
  uniqueYears,
}: {
  text: string;
  onText: (v: string) => void;
  type: string;
  onType: (v: "" | "L" | "P") => void;
  year: string;
  onYear: (v: string) => void;
  sortKey: string;
  onSortKey: (v: string) => void;
  total: number;
  filtered: number;
  uniqueYears: string[];
}) {
  const ring = "focus:ring-primary-300 focus:border-primary-400";
  const hasFilter = text !== "" || type !== "" || year !== "";

  return (
    <div className="px-4 py-3 border-b border-gray-100 bg-gray-50/60 flex flex-wrap items-center gap-2">
      <div className="relative flex-1 min-w-[180px]">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
        <input
          value={text}
          onChange={(e) => onText(e.target.value)}
          placeholder="Search department, program, course ID, subject, teacher…"
          className={cn(
            "w-full pl-8 pr-8 py-1.5 text-xs border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2",
            ring,
          )}
        />
        {text && (
          <button
            onClick={() => onText("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="h-5 w-px bg-gray-200 shrink-0" />

      <select
        value={type}
        onChange={(e) => onType(e.target.value as "" | "L" | "P")}
        className={cn(
          "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2",
          ring,
          !type && "text-gray-400",
        )}
      >
        <option value="">All Types</option>
        <option value="L">Lecture</option>
        <option value="P">Lab</option>
      </select>

      <select
        value={year}
        onChange={(e) => onYear(e.target.value)}
        className={cn(
          "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2",
          ring,
          !year && "text-gray-400",
        )}
      >
        <option value="">All Years</option>
        {uniqueYears.map((y) => (
          <option key={y} value={y}>
            Year {y}
          </option>
        ))}
      </select>

      {hasFilter && (
        <button
          onClick={() => {
            onText("");
            onType("");
            onYear("");
          }}
          className="text-xs font-medium text-gray-500 hover:text-gray-700 flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
        >
          <X className="w-3 h-3" /> Clear
        </button>
      )}

      <div className="h-5 w-px bg-gray-200 shrink-0" />

      <select
        value={sortKey}
        onChange={(e) => onSortKey(e.target.value)}
        className={cn(
          "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-2",
          ring,
          !sortKey && "text-gray-400",
        )}
      >
        <option value="">Sort by…</option>
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>

      <span className="text-xs text-gray-400 ml-auto">
        {hasFilter && filtered !== total ? (
          <>
            <span className="font-semibold text-gray-600">{filtered}</span> of{" "}
            {total}
          </>
        ) : (
          <span className="font-semibold text-gray-600">{total}</span>
        )}{" "}
        activities
      </span>
    </div>
  );
}

// ─── Guide Card ──────────────────────────────────────────────────────────────
function GuideCard({
  icon,
  title,
  defaultOpen = false,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-5 py-3 bg-gray-50 border-b border-gray-200 hover:bg-gray-100 transition-colors text-left"
      >
        <span className="text-primary-500">{icon}</span>
        <span className="font-semibold text-gray-800 text-sm flex-1">
          {title}
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-gray-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
        )}
      </button>
      {open && <div className="px-5 py-4">{children}</div>}
    </div>
  );
}

// ─── Shared display helper ───────────────────────────────────────────────────
function safeDisplay(value: unknown): string {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    value === "nan" ||
    value === "NaN"
  )
    return "—";
  if (typeof value === "number" && Number.isNaN(value)) return "—";
  const s = String(value);
  if (s.toLowerCase() === "nan") return "—";
  return s;
}

function shortCodeDisplay(value: unknown): string {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    value === "nan" ||
    value === "NaN"
  )
    return "-";
  const s = String(value).trim();
  if (!s || s.toLowerCase() === "nan" || s === "—" || s === "-") return "-";
  return s;
}

// ─── Option Modal (Time Only / Standing list) ───────────────────────────────
function OptionModal({
  type,
  activities,
  onClose,
}: {
  type: "time_only" | "standing";
  activities: CourseActivity[];
  onClose: () => void;
}) {
  const isTimeOnly = type === "time_only";
  const title = isTimeOnly ? "Time Only Activities" : "Standing Activities";
  const badgeClass = isTimeOnly
    ? "bg-violet-100 text-violet-700 border-violet-200"
    : "bg-amber-100 text-amber-700 border-amber-200";

  // Lock body scroll while modal is open
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-[108rem] flex flex-col"
        style={{ maxHeight: "calc(100vh - 4rem)" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 rounded-t-2xl shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-gray-800">{title}</h2>
            <span
              className={cn(
                "inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border",
                badgeClass,
              )}
            >
              {activities.length}{" "}
              {activities.length === 1 ? "activity" : "activities"}
            </span>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 transition-colors p-1.5 rounded-lg hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Table */}
        <div className="overflow-y-auto overflow-x-auto flex-1">
          <table className="w-full min-w-[78rem] table-fixed text-sm text-center">
            <colgroup>
              <col className="w-10" />
              <col className="w-32" />
              <col className="w-40" />
              <col className="w-12" />
              <col className="w-24" />
              <col className="w-[18rem]" />
              <col className="w-16" />
              <col className="w-24" />
              <col className="w-24" />
              <col className="w-14" />
              <col className="w-14" />
              <col className="w-14" />
            </colgroup>
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                <th className="px-3 py-3 text-center">#</th>
                <th className="px-3 py-3 text-center">Department</th>
                <th className="px-3 py-3 text-center">Program</th>
                <th className="px-3 py-3 text-center">Year</th>
                <th className="px-3 py-3 text-center">Course ID</th>
                <th className="px-3 py-3 text-center">Subject</th>
                <th className="px-3 py-3 text-center">Type</th>
                <th className="px-3 py-3 text-center whitespace-nowrap">
                  Credit (L-P-S)
                </th>
                <th className="px-3 py-3 text-center whitespace-nowrap">SG</th>
                <th className="px-3 py-3 text-center">Group</th>
                <th className="px-3 py-3 text-center">Pair</th>
                <th className="px-3 py-3 text-center">Enroll</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {activities.length === 0 ? (
                <tr>
                  <td
                    colSpan={12}
                    className="px-3 py-12 text-center text-gray-400 text-sm"
                  >
                    No {isTimeOnly ? "time-only" : "standing"} activities.
                  </td>
                </tr>
              ) : (
                activities.map((act, idx) => {
                  const isLab = act.type === "P";
                  return (
                    <tr
                      key={act.activity_id}
                      className={cn(
                        "transition-colors hover:bg-gray-50",
                        isTimeOnly ? "bg-violet-50/40" : "bg-amber-50/40",
                      )}
                    >
                      <td className="px-3 py-3 text-gray-400 text-xs tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-500 whitespace-nowrap">
                        {safeDisplay(act.department)}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-500">
                        <div className="max-w-[11rem] mx-auto whitespace-normal break-words leading-snug">
                          {safeDisplay(act.program)}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {safeDisplay(act.year)}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap">
                        {act.subject_code}
                      </td>
                      <td className="px-3 py-3">
                        <div className="max-w-[16rem] mx-auto whitespace-normal break-normal text-sm font-medium text-gray-800 leading-snug">
                          {safeDisplay(act.name_eng)}
                        </div>
                        {act.teacher && (
                          <div className="text-xs text-gray-400 mt-0.5">
                            {act.teacher}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                            isLab
                              ? "bg-orange-100 text-orange-700"
                              : "bg-blue-100 text-blue-700",
                          )}
                        >
                          {isLab ? "Lab" : "Lecture"}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="text-xs font-semibold text-gray-700">
                          {safeDisplay(act.credit)}
                        </span>
                        <span className="text-xs text-gray-400 font-mono ml-1">
                          ({safeDisplay(act.lps)})
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap">
                        {shortCodeDisplay(act.subject_group)}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {safeDisplay(act.section)}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {shortCodeDisplay(act.pair_group)}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-600 tabular-nums font-mono">
                        {act.enrollment > 0 ? act.enrollment : "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Locked Rooms Modal ──────────────────────────────────────────────────────
function LockedRoomsModal({
  activities,
  lockedRooms,
  rooms,
  onClose,
}: {
  activities: CourseActivity[];
  lockedRooms: Record<string, string>;
  rooms: Room[];
  onClose: () => void;
}) {
  const roomMap = useMemo(() => {
    const m = new Map<string, Room>();
    for (const r of rooms) m.set(`${r.building}_${r.room_no}`, r);
    return m;
  }, [rooms]);

  const lockedActivities = useMemo(() => {
    const lockedIds = new Set(Object.keys(lockedRooms));
    return activities
      .filter((a) => lockedIds.has(a.activity_id))
      .map((a) => ({
        ...a,
        roomId: lockedRooms[a.activity_id],
        room: roomMap.get(lockedRooms[a.activity_id]),
      }));
  }, [activities, lockedRooms, roomMap]);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-[108rem] flex flex-col"
        style={{ maxHeight: "calc(100vh - 4rem)" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 rounded-t-2xl shrink-0">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-gray-800">Locked Room Activities</h2>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border bg-sky-100 text-sky-700 border-sky-200">
              {lockedActivities.length}{" "}
              {lockedActivities.length === 1 ? "activity" : "activities"}
            </span>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 transition-colors p-1.5 rounded-lg hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Table */}
        <div className="overflow-y-auto overflow-x-auto flex-1">
          <table className="w-full min-w-[90rem] table-fixed text-sm text-center">
            <colgroup>
              <col className="w-10" />
              <col className="w-32" />
              <col className="w-40" />
              <col className="w-12" />
              <col className="w-24" />
              <col className="w-[16rem]" />
              <col className="w-16" />
              <col className="w-14" />
              <col className="w-14" />
              <col className="w-20" />
              <col className="w-24" />
              <col className="w-16" />
            </colgroup>
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                <th className="px-3 py-3 text-center">#</th>
                <th className="px-3 py-3 text-center">Department</th>
                <th className="px-3 py-3 text-center">Program</th>
                <th className="px-3 py-3 text-center">Year</th>
                <th className="px-3 py-3 text-center">Course ID</th>
                <th className="px-3 py-3 text-center">Subject</th>
                <th className="px-3 py-3 text-center">Type</th>
                <th className="px-3 py-3 text-center">Group</th>
                <th className="px-3 py-3 text-center">Enroll</th>
                <th className="px-3 py-3 text-center">Locked Room</th>
                <th className="px-3 py-3 text-center">Building</th>
                <th className="px-3 py-3 text-center">Capacity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {lockedActivities.length === 0 ? (
                <tr>
                  <td
                    colSpan={12}
                    className="px-3 py-12 text-center text-gray-400 text-sm"
                  >
                    No locked room activities.
                  </td>
                </tr>
              ) : (
                lockedActivities.map((act, idx) => {
                  const isLab = act.type === "P";
                  const roomDisplay = act.room
                    ? act.room.room_no
                    : act.roomId.split("_").slice(1).join("_") || act.roomId;
                  const buildingDisplay = act.room
                    ? `${act.room.building_name} (${act.room.building})`
                    : act.roomId.split("_")[0] || "—";
                  const capacityDisplay = act.room ? act.room.capacity : "—";
                  const capLevel =
                    act.room && act.enrollment > 0
                      ? act.enrollment <= act.room.capacity
                        ? "ok"
                        : act.enrollment - act.room.capacity <= act.room.capacity * 0.10
                          ? "orange"
                          : "red"
                      : "ok";

                  return (
                    <tr
                      key={act.activity_id}
                      className="transition-colors hover:bg-gray-50 bg-sky-50/40"
                    >
                      <td className="px-3 py-3 text-gray-400 text-xs tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-500 whitespace-nowrap">
                        {safeDisplay(act.department)}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-500">
                        <div className="max-w-[11rem] mx-auto whitespace-normal break-words leading-snug">
                          {safeDisplay(act.program)}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {safeDisplay(act.year)}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {safeDisplay(act.subject_code)}
                      </td>
                      <td className="px-3 py-3 text-left">
                        <div className="max-w-[15rem] mx-auto whitespace-normal break-words text-xs text-gray-700 leading-snug">
                          {safeDisplay(act.name_eng)}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                            isLab
                              ? "bg-orange-100 text-orange-700"
                              : "bg-blue-100 text-blue-700",
                          )}
                        >
                          {isLab ? "Lab" : "Lecture"}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-gray-600">
                        {safeDisplay(act.section)}
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-600 tabular-nums font-mono">
                        {act.enrollment > 0 ? act.enrollment : "—"}
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-sky-100 text-sky-700 border border-sky-200">
                          <Lock className="w-3 h-3" />
                          {roomDisplay}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-500 whitespace-nowrap">
                        {buildingDisplay}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "text-xs tabular-nums font-mono px-1.5 py-0.5 rounded",
                            capLevel === "orange" &&
                              "bg-orange-100 text-orange-700 font-semibold",
                            capLevel === "red" &&
                              "bg-red-100 text-red-700 font-semibold",
                            capLevel === "ok" && "text-gray-600",
                          )}
                        >
                          {capacityDisplay}
                          {capLevel === "orange" && " ⚠"}
                          {capLevel === "red" && " ⚠"}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function TimetablePage() {
  const router = useRouter();
  const { user } = useAuthStore();

  if (user && user.role !== "ADMIN") {
    router.replace("/home");
    return null;
  }

  const draft = useTimetableDraftStore();
  const {
    name,
    objective,
    fileName,
    fileToken,
    activities,
    lockedRooms,
    timeOnlyIds,
    standingIds,
  } = draft;

  const [file, setFile] = useState<File | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const reuploadRef = useRef<HTMLInputElement>(null);
  const [expandedTeachers, setExpandedTeachers] = useState<Set<string>>(
    new Set(),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAutoMapping, setIsAutoMapping] = useState(false);
  const [showConfirmSolve, setShowConfirmSolve] = useState(false);

  // Filter + sort
  const [filterText, setFilterText] = useState("");
  const [filterType, setFilterType] = useState<"" | "L" | "P">("");
  const [filterYear, setFilterYear] = useState("");
  const [sortKey, setSortKey] = useState("");
  const sortDir: SortDir = "asc";

  // Collapse / show-all
  const [activeShowAll, setActiveShowAll] = useState(false);

  // Option modal (time_only / standing list popup)
  const [optionModal, setOptionModal] = useState<
    "time_only" | "standing" | null
  >(null);

  // Locked rooms modal
  const [showLockedModal, setShowLockedModal] = useState(false);

  // Derived
  const timeOnlySet = useMemo(() => new Set(timeOnlyIds), [timeOnlyIds]);
  const standingSet = useMemo(() => new Set(standingIds), [standingIds]);

  // Map canonical_id → all activity_ids in that group (same physical class)
  const canonicalGroups = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of activities) {
      const cid = a.canonical_id;
      if (!map.has(cid)) map.set(cid, []);
      map.get(cid)!.push(a.activity_id);
    }
    return map;
  }, [activities]);

  const filteredActive = useMemo(
    () =>
      applySortFilter(
        activities,
        filterText,
        filterType,
        filterYear,
        sortKey,
        sortDir,
      ),
    [activities, filterText, filterType, filterYear, sortKey, sortDir],
  );

  // Sliced display lists
  const displayedActive = activeShowAll
    ? filteredActive
    : filteredActive.slice(0, PAGE_SIZE);
  const hasMoreActive = filteredActive.length > PAGE_SIZE;

  // Unique years for filter dropdown
  const uniqueYears = useMemo(
    () => [...new Set(activities.map((a) => a.year).filter(Boolean))].sort(),
    [activities],
  );

  const roomCapacity = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of rooms) map[`${r.building}_${r.room_no}`] = r.capacity;
    return map;
  }, [rooms]);

  const displayValue = safeDisplay;

  useEffect(() => {
    roomsApi
      .list()
      .then((res) => {
        const sorted = [...res.data].sort((a, b) => {
          const bldg = a.building.localeCompare(b.building);
          if (bldg !== 0) return bldg;
          return a.room_no.localeCompare(b.room_no, undefined, { numeric: true });
        });
        setRooms(sorted);
      })
      .catch(() => toast.error("Failed to load rooms"));
  }, []);

  // Reset filters + pagination when file changes
  useEffect(() => {
    setFilterText("");
    setFilterType("");
    setFilterYear("");
    setActiveShowAll(false);
  }, [fileToken]);

  // Collapse back to page 1 when filters change
  useEffect(() => {
    setActiveShowAll(false);
  }, [filterText, filterType, filterYear, sortKey]);

  const runPreview = async (selectedFile: File) => {
    setIsPreviewing(true);
    draft.setPreview("", "", []);
    try {
      const res = await schedulesApi.preview(selectedFile);
      draft.setPreview(
        selectedFile.name,
        res.data.file_token,
        res.data.activities,
      );
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to parse file");
      setFile(null);
    } finally {
      setIsPreviewing(false);
    }
  };

  const onDrop = useCallback((accepted: File[]) => {
    const f = accepted[0];
    if (!f) return;
    validateCourseCsvHeaders(f).then((missing) => {
      if (missing.length > 0) {
        toast.error(`Missing required columns: ${missing.join(", ")}`, {
          duration: 6000,
        });
        return;
      }
      setFile(f);
      runPreview(f);
    });
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "text/csv": [".csv"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
    multiple: false,
  });

  // Capacity overflow thresholds (matches backend capacity_soft_overflow_ratio = 0.10)
  const getRoomLevel = (
    enrollment: number,
    capacity: number,
  ): "green" | "orange" | "red" => {
    if (capacity <= 0 || enrollment <= 0) return "green";
    if (enrollment <= capacity) return "green";
    if (enrollment - capacity <= capacity * 0.10) return "orange"; // ≤10% over → warn
    return "red"; // >10% over → strong warn
  };

  // Map activity_id → canonical_id for quick lookup
  const activityCanonical = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of activities) map.set(a.activity_id, a.canonical_id);
    return map;
  }, [activities]);

  // Get all sibling activity_ids that share the same physical class
  const getSiblingIds = (activityId: string): string[] => {
    const cid = activityCanonical.get(activityId);
    if (!cid) return [activityId];
    return canonicalGroups.get(cid) ?? [activityId];
  };

  const handleLockRoom = (
    activityId: string,
    roomId: string,
    enrollment: number,
  ) => {
    const currentRooms = useTimetableDraftStore.getState().lockedRooms;
    const siblings = getSiblingIds(activityId);
    if (!roomId) {
      const next = { ...currentRooms };
      for (const id of siblings) delete next[id];
      draft.setLockedRooms(next);
      return;
    }
    const cap = roomCapacity[roomId] ?? 0;
    const level = getRoomLevel(enrollment, cap);
    if (level === "red")
      toast.error(
        `Capacity warning: enrollment (${enrollment}) exceeds room capacity (${cap}) by more than 10%. The solver will try to avoid this assignment.`,
        { icon: "🔴" },
      );
    else if (level === "orange")
      toast(
        `Capacity notice: enrollment (${enrollment}) slightly exceeds room capacity (${cap}) by ≤10%.`,
        { icon: "🟠" },
      );
    const next = { ...currentRooms };
    for (const id of siblings) next[id] = roomId;
    draft.setLockedRooms(next);
  };

  // ─── Option (Time Only / Standing) ────────────────────────────────────────
  const getActivityOption = (activityId: string): ActivityOption => {
    if (timeOnlySet.has(activityId)) return "time_only";
    if (standingSet.has(activityId)) return "standing";
    return "";
  };

  const setActivityOption = (activityId: string, option: ActivityOption) => {
    const current = useTimetableDraftStore.getState();
    const siblings = getSiblingIds(activityId);
    const siblingSet = new Set(siblings);

    // Remove all siblings from both sets
    let newTimeOnly = current.timeOnlyIds.filter((id) => !siblingSet.has(id));
    let newStanding = current.standingIds.filter((id) => !siblingSet.has(id));

    // Remove room locks for all siblings when setting any option
    if (option !== "") {
      const next = { ...current.lockedRooms };
      for (const id of siblings) delete next[id];
      draft.setLockedRooms(next);
    }

    if (option === "time_only") {
      newTimeOnly = [...newTimeOnly, ...siblings];
      draft.setTimeOnlyIds(newTimeOnly);
      draft.setStandingIds(newStanding);
    } else if (option === "standing") {
      newStanding = [...newStanding, ...siblings];
      draft.setTimeOnlyIds(newTimeOnly);
      draft.setStandingIds(newStanding);
    } else {
      draft.setTimeOnlyIds(newTimeOnly);
      draft.setStandingIds(newStanding);
    }
  };

  const handleAutoMap = async () => {
    if (!fileToken) return toast.error("Please upload a file first");
    setIsAutoMapping(true);
    try {
      const res = await schedulesApi.autoMap(fileToken);
      const { time_only_ids, standing_ids, locked_rooms, summary } = res.data;
      draft.setTimeOnlyIds(time_only_ids);
      draft.setStandingIds(standing_ids);
      draft.setLockedRooms(locked_rooms);
      toast.success(
        `Auto-mapped: ${summary.time_only_matched} time-only, ${summary.standing_matched} standing, ${summary.locked_rooms_matched} locked rooms`,
      );
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Auto-map failed");
    } finally {
      setIsAutoMapping(false);
    }
  };

  const handleConfirmSolve = async () => {
    setShowConfirmSolve(false);
    setIsSubmitting(true);
    try {
      const res = await schedulesApi.create({
        name,
        objective: objective || undefined,
        file_token: fileToken,
        locked_rooms:
          Object.keys(lockedRooms).length > 0 ? lockedRooms : undefined,
        time_only_activity_ids:
          timeOnlyIds.length > 0 ? timeOnlyIds : undefined,
        standing_activity_ids: standingIds.length > 0 ? standingIds : undefined,
      });
      draft.clearDraft();
      toast.success("Solver started! Check History for results.");
      router.push(`/history/${res.data.schedule_id}`);
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to start scheduler");
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasPreviewed = activities.length > 0 && !isPreviewing;

  const onReuploadChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = "";
    validateCourseCsvHeaders(f).then((missing) => {
      if (missing.length > 0) {
        toast.error(`Missing required columns: ${missing.join(", ")}`, {
          duration: 6000,
        });
        return;
      }
      setFile(f);
      runPreview(f);
    });
  };

  const renderTeacher = (act: CourseActivity) => {
    if (!act.teacher) return null;
    const teachers = splitTeacherDisplay(act.teacher);
    const isMultiple = teachers.length > 1;
    const isExpanded = expandedTeachers.has(act.activity_id);
    if (!isMultiple) {
      return (
        <div className="text-xs text-gray-400 mt-0.5 leading-relaxed">
          {act.teacher}
        </div>
      );
    }
    return (
      <div
        className="text-xs text-gray-400 mt-0.5 cursor-pointer hover:text-gray-600 leading-relaxed"
        onClick={(e) => {
          e.stopPropagation();
          setExpandedTeachers((prev) => {
            const next = new Set(prev);
            next.has(act.activity_id)
              ? next.delete(act.activity_id)
              : next.add(act.activity_id);
            return next;
          });
        }}
      >
        {isExpanded ? (
          <div className="flex flex-col gap-0.5 items-center">
            {teachers.map((t, i) => (
              <span key={i}>{t.trim()}</span>
            ))}
            <span className="inline-flex items-center gap-0.5 text-primary-500 mt-0.5">
              <ChevronUp className="w-3 h-3" /> collapse
            </span>
          </div>
        ) : (
          <span className="inline-flex items-center gap-1">
            <span className="truncate max-w-[160px]">{teachers[0].trim()}</span>
            <span className="shrink-0 bg-gray-100 text-gray-500 rounded px-1 py-px text-[10px] font-medium">
              +{teachers.length - 1}
            </span>
            <ChevronDown className="w-3 h-3 shrink-0 text-gray-400" />
          </span>
        )}
      </div>
    );
  };

  // ─── Activity row renderer ─────────────────────────────────────────────────
  const renderActiveRow = (act: CourseActivity, idx: number) => {
    const isLab = act.type === "P";
    const option = getActivityOption(act.activity_id);
    const selectedRoom = lockedRooms[act.activity_id];
    const selectedCap = selectedRoom ? (roomCapacity[selectedRoom] ?? 0) : 0;
    const selectedLevel = selectedRoom
      ? getRoomLevel(act.enrollment, selectedCap)
      : null;

    return (
      <tr
        key={act.activity_id}
        className={cn(
          "transition-colors animate-fade-in hover:bg-gray-50",
          option === "time_only" && "bg-violet-50/40",
          option === "standing" && "bg-amber-50/40",
        )}
        style={{ animationDelay: `${Math.min(idx * 20, 400)}ms` }}
      >
        <td className="px-3 py-3 text-gray-400 text-xs tabular-nums text-center">
          {idx + 1}
        </td>
        <td className="px-3 py-3 text-xs text-gray-500 text-center whitespace-nowrap">
          {displayValue(act.department)}
        </td>
        <td className="px-3 py-3 text-xs text-gray-500 text-center">
          <div className="max-w-[11rem] mx-auto whitespace-normal break-words leading-snug">
            {displayValue(act.program)}
          </div>
        </td>
        <td className="text-center px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap">
          {act.year && <span className="tabular-nums">{act.year}</span>}
        </td>
        <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap text-center">
          {act.subject_code}
        </td>
        <td className="px-3 py-3 text-center">
          <div className="max-w-[16rem] mx-auto whitespace-normal break-normal text-sm font-medium text-gray-800 leading-snug text-center">
            {act.name_eng || "—"}
          </div>
          {renderTeacher(act)}
        </td>
        <td className="px-3 py-3 text-center">
          <span
            className={cn(
              "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
              isLab
                ? "bg-orange-100 text-orange-700"
                : "bg-blue-100 text-blue-700",
            )}
          >
            {isLab ? "Lab" : "Lecture"}
          </span>
        </td>
        <td className="px-3 py-3 whitespace-nowrap text-center">
          <span className="text-xs font-semibold text-gray-700">
            {act.credit}
          </span>
          <span className="text-xs text-gray-400 font-mono ml-1">
            ({act.lps})
          </span>
        </td>
        <td className="px-3 py-3 text-center whitespace-nowrap">
          <span className="text-xs text-gray-600 font-mono">
            {shortCodeDisplay(act.subject_group)}
          </span>
        </td>
        <td className="text-center px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap">
          <span className="tabular-nums">{act.section}</span>
        </td>
        <td className="px-3 py-3 text-center">
          <span className="tabular-nums text-gray-600 text-xs font-mono">
            {shortCodeDisplay(act.pair_group)}
          </span>
        </td>
        <td className="px-3 py-3 text-center">
          <span className="text-xs text-gray-600 tabular-nums font-mono">
            {act.enrollment > 0 ? act.enrollment : displayValue(act.enrollment)}
          </span>
        </td>
        {/* Room column */}
        <td className="px-3 py-3">
          {option ? (
            <div className="flex items-center justify-center">
              <span
                className={cn(
                  "inline-flex items-center px-2 py-1 rounded-md text-xs font-semibold",
                  option === "time_only" &&
                    "bg-violet-100 text-violet-700 border border-violet-200",
                  option === "standing" &&
                    "bg-amber-100 text-amber-700 border border-amber-200",
                )}
              >
                {option === "time_only" ? "Time Only" : "Standing"}
              </span>
            </div>
          ) : (
            <select
              value={selectedRoom || ""}
              onChange={(e) =>
                handleLockRoom(act.activity_id, e.target.value, act.enrollment)
              }
              className={cn(
                "input-field !py-1 !text-xs !w-full text-center",
                selectedLevel === "green" &&
                  "!border-green-400 !bg-green-50 !text-green-700 !ring-green-200",
                selectedLevel === "orange" &&
                  "!border-orange-400 !bg-orange-50 !text-orange-700 !ring-orange-200",
                selectedLevel === "red" &&
                  "!border-red-400 !bg-red-50 !text-red-700 !ring-red-200",
              )}
            >
              <option value="">— Unlocked —</option>
              {rooms.map((r) => {
                const roomId = `${r.building}_${r.room_no}`;
                const level = getRoomLevel(act.enrollment, r.capacity);
                return (
                  <option
                    key={r.id}
                    value={roomId}
                  >
                    {r.building} {r.room_no} ({r.capacity})
                    {level === "orange" ? " 🟠" : level === "red" ? " 🔴" : ""}
                  </option>
                );
              })}
            </select>
          )}
        </td>
        {/* Option column */}
        <td className="px-3 py-3">
          <select
            value={option}
            onChange={(e) =>
              setActivityOption(
                act.activity_id,
                e.target.value as ActivityOption,
              )
            }
            className={cn(
              "input-field !py-1 !text-xs !w-full text-center",
              option === "time_only" &&
                "!border-violet-300 !bg-violet-50 !text-violet-700",
              option === "standing" &&
                "!border-amber-300 !bg-amber-50 !text-amber-700",
            )}
          >
            <option value="">— Normal —</option>
            <option value="time_only">Time Only</option>
            <option value="standing">Standing</option>
          </select>
        </td>
      </tr>
    );
  };

  // Shared colgroup
  const sharedColgroup = (
    <colgroup>
      <col className="w-10" /> {/* # */}
      <col className="w-36" /> {/* Department */}
      <col className="w-44" /> {/* Program */}
      <col className="w-14" /> {/* Year */}
      <col className="w-28" /> {/* Course ID */}
      <col className="w-[22rem]" /> {/* Subject */}
      <col className="w-20" /> {/* Type */}
      <col className="w-28" /> {/* Credit */}
      <col className="w-16" /> {/* SG */}
      <col className="w-14" /> {/* Group */}
      <col className="w-14" /> {/* Pair */}
      <col className="w-14" /> {/* Enroll */}
      <col className="w-40" /> {/* Room */}
      <col className="w-32" /> {/* Option */}
    </colgroup>
  );

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar active="timetable" />

      <main className="flex-1 px-6 py-8 max-w-[122rem] mx-auto w-full animate-fade-in">
        {/* Top card */}
        <div className="card overflow-hidden mb-6">
          <div className="px-8 pt-7 pb-5">
            <h2 className="text-xl font-bold text-gray-900">New Timetable</h2>
          </div>
          <div className="h-px bg-gray-100" />
          <div className="px-8 py-6">
            <div className="flex flex-wrap gap-6 items-end">
              <div className="flex-1 min-w-[180px]">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Name
                </label>
                <input
                  value={name}
                  onChange={(e) => draft.setName(e.target.value)}
                  placeholder="Enter schedule name"
                  className="input-field"
                />
              </div>
              <div className="flex-1 min-w-[180px]">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Objective
                </label>
                <select
                  value={objective}
                  onChange={(e) => draft.setObjective(e.target.value)}
                  className={`input-field ${!objective ? "text-gray-400" : "text-gray-900"}`}
                >
                  <option value="" className="text-gray-400">
                    — No objective —
                  </option>
                  {OBJECTIVES.map((o) => (
                    <option key={o.value} value={o.value} className="text-gray-900">
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!hasPreviewed && (
              <div className="mt-6">
                <div
                  {...getRootProps()}
                  className={cn(
                    "border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center gap-3 cursor-pointer transition-colors",
                    isDragActive
                      ? "border-primary-500 bg-orange-50"
                      : file
                        ? "border-green-400 bg-green-50"
                        : "border-gray-300 hover:border-gray-400 bg-white",
                  )}
                >
                  <input {...getInputProps()} />
                  <CloudUpload
                    className={cn(
                      "w-8 h-8",
                      file ? "text-green-500" : "text-gray-400",
                    )}
                  />
                  {isPreviewing ? (
                    <p className="text-sm text-primary-500 font-medium">
                      Parsing file…
                    </p>
                  ) : file ? (
                    <p className="text-sm font-medium text-green-600 text-center">
                      {file.name}
                      <span className="block text-xs text-gray-400 font-normal mt-0.5">
                        Drop a new file to replace
                      </span>
                    </p>
                  ) : (
                    <p className="text-sm text-gray-400 text-center">
                      {isDragActive
                        ? "Drop it here…"
                        : "Click or drag .csv / .xlsx to upload"}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── Guide Container ──────────────────────────────────────────────── */}
        {(isPreviewing || hasPreviewed) && (
          <div className="mb-4 space-y-2 animate-fade-in">
            {/* Locked Room guide */}
            <GuideCard
              icon={<Lock className="w-4 h-4" />}
              title="Locked Room"
              defaultOpen={false}
            >
              <div className="space-y-3 text-xs text-gray-600 leading-relaxed">
                <p>
                  Each activity row has a <strong>Room</strong> dropdown that
                  lets you assign a specific room. When you lock a room, the
                  solver is forced to schedule that activity in the chosen room.
                </p>
                <div>
                  <p className="font-semibold text-gray-700 mb-1">
                    How to select:
                  </p>
                  <ul className="space-y-1 ml-3">
                    <li className="flex items-start gap-1.5">
                      <span className="mt-px shrink-0">•</span>
                      <span>
                        Click the <strong>Room</strong> dropdown in any activity
                        row.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="mt-px shrink-0">•</span>
                      <span>
                        Rooms are sorted by building and filtered to fit the
                        activity's enrollment size.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="mt-px shrink-0">•</span>
                      <span>
                        Select a room to lock it, or choose the empty option to
                        let the solver decide.
                      </span>
                    </li>
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-gray-700 mb-1">
                    Color indicators:
                  </p>
                  <ul className="space-y-1 ml-3">
                    <li className="flex items-start gap-1.5">
                      <span className="shrink-0 w-2.5 h-2.5 rounded-full bg-green-400 mt-1" />
                      <span>
                        <strong>Green</strong> — Room capacity comfortably fits
                        the enrollment.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="shrink-0 w-2.5 h-2.5 rounded-full bg-yellow-400 mt-1" />
                      <span>
                        <strong>Yellow</strong> — Room is a tight fit (capacity
                        close to enrollment).
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="shrink-0 w-2.5 h-2.5 rounded-full bg-red-400 mt-1" />
                      <span>
                        <strong>Red (disabled)</strong> — Room is too small for
                        the activity.
                      </span>
                    </li>
                  </ul>
                </div>
              </div>
            </GuideCard>

            {/* Option Selection guide */}
            <GuideCard
              icon={<Settings2 className="w-4 h-4" />}
              title="Option Selection"
              defaultOpen={false}
            >
              <div className="space-y-3 text-xs text-gray-600 leading-relaxed">
                <p>
                  The <strong>Option</strong> column controls how the solver
                  handles each activity. Use the dropdown in each row to change
                  the option.
                </p>
                <div>
                  <p className="font-semibold text-gray-700 mb-1">
                    Available options:
                  </p>
                  <ul className="space-y-2 ml-3">
                    <li className="flex items-start gap-1.5">
                      <span className="mt-px shrink-0">•</span>
                      <span>
                        <strong>Normal</strong> (default) — The solver assigns
                        both a time slot and a room to this activity.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="inline-block shrink-0 w-2.5 h-2.5 rounded-full bg-violet-400 mt-1" />
                      <span>
                        <strong>Time Only</strong> — The solver assigns a time
                        slot but <em>no room</em>. Useful for online classes or
                        activities held in external venues.
                      </span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="inline-block shrink-0 w-2.5 h-2.5 rounded-full bg-amber-400 mt-1" />
                      <span>
                        <strong>Standing</strong> — The activity is excluded
                        from the solver entirely. It appears in the final
                        timetable with no room or time assigned. Useful for
                        self-study, internships, or advisory sessions.
                      </span>
                    </li>
                  </ul>
                </div>
                <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2.5">
                  <p className="text-xs text-blue-700">
                    <strong>Tip:</strong> Activities set to Time Only or
                    Standing will have their row highlighted in violet or amber
                    respectively, making them easy to identify at a glance.
                  </p>
                </div>
              </div>
            </GuideCard>
          </div>
        )}

        <input
          ref={reuploadRef}
          type="file"
          accept=".csv,.xlsx"
          className="hidden"
          onChange={onReuploadChange}
        />

        {/* ── Activities card ──────────────────────────────────────────────── */}
        {(isPreviewing || hasPreviewed) && (
          <div className="card overflow-hidden mb-4 animate-fade-in">
            {/* Card header */}
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-gray-500" />
                <h3 className="font-semibold text-gray-800">
                  Course Activities
                </h3>
                {hasPreviewed && fileName && (
                  <div className="flex items-center gap-2 ml-2">
                    <span className="inline-flex items-center gap-1.5 bg-green-50 border border-green-200 text-green-700 text-xs font-medium px-2.5 py-1 rounded-md">
                      <CloudUpload className="w-3.5 h-3.5" />
                      {fileName}
                    </span>
                    <span className="text-xs text-gray-400">
                      {activities.length} activities
                    </span>
                    {timeOnlyIds.length > 0 && (
                      <button
                        onClick={() => setOptionModal("time_only")}
                        className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-md hover:bg-violet-100 transition-colors cursor-pointer"
                      >
                        {timeOnlyIds.length} time-only
                      </button>
                    )}
                    {standingIds.length > 0 && (
                      <button
                        onClick={() => setOptionModal("standing")}
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md hover:bg-amber-100 transition-colors cursor-pointer"
                      >
                        {standingIds.length} standing
                      </button>
                    )}
                    {Object.keys(lockedRooms).length > 0 && (
                      <button
                        onClick={() => setShowLockedModal(true)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md hover:bg-sky-100 transition-colors cursor-pointer"
                      >
                        <Lock className="w-3 h-3" />
                        {Object.keys(lockedRooms).length} locked
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-3">
                {hasPreviewed && (
                  <>
                    <button
                      onClick={() => reuploadRef.current?.click()}
                      className="flex items-center gap-2 text-sm border border-gray-300 hover:border-gray-400 text-gray-700 font-medium px-4 py-2 rounded-lg transition-colors"
                    >
                      <UploadCloud className="w-4 h-4" /> Upload New File
                    </button>
                    <button
                      onClick={() =>
                        exportActivitiesCSV(activities, name || fileName)
                      }
                      className="flex items-center gap-1.5 text-sm border border-gray-300 hover:border-gray-400 text-gray-600 font-medium px-3 py-2 rounded-lg transition-colors"
                    >
                      <Download className="w-4 h-4" /> Export
                    </button>
                    <button
                      onClick={handleAutoMap}
                      disabled={isAutoMapping || !fileToken}
                      className="flex items-center gap-1.5 text-sm border border-violet-300 hover:border-violet-400 bg-violet-50 hover:bg-violet-100 text-violet-700 font-medium px-3 py-2 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <Wand2 className="w-4 h-4" />
                      {isAutoMapping ? "Mapping…" : "Auto Map"}
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    if (!name.trim())
                      return toast.error("Please enter a schedule name");
                    if (!fileToken)
                      return toast.error("Please upload a file first");
                    setShowConfirmSolve(true);
                  }}
                  disabled={isSubmitting || isPreviewing || !hasPreviewed}
                  className="flex items-center gap-2 text-sm bg-primary-500 hover:bg-primary-600 text-white font-semibold px-5 py-2 rounded-lg transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? "Starting…" : "Start Solver"}
                </button>
              </div>
            </div>

            {isPreviewing ? (
              <div className="overflow-x-auto">
                <table className={TIMETABLE_TABLE_CLASS}>
                  {sharedColgroup}
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                      <th className="px-3 py-3" />
                      {[
                        "Department",
                        "Program",
                        "Year",
                        "Course ID",
                        "Subject",
                        "Type",
                        "Credit (L-P-S)",
                        "SG",
                        "Group",
                        "Pair",
                        "Enroll",
                        "Room",
                        "Option",
                      ].map((h) => (
                        <th
                          key={h}
                          className={cn(
                            "px-3 py-3 text-center",
                            h === "Credit (L-P-S)" && "whitespace-nowrap",
                          )}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...Array(8)].map((_, i) => (
                      <tr key={i} className="border-b border-gray-50">
                        <td className="px-3 py-3">
                          <div className="h-4 w-5 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-28 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-32 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-6 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-20 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-40 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-5 w-14 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-16 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-20 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-6 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-6 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-4 w-8 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-8 w-32 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                        <td className="px-3 py-3">
                          <div className="h-8 w-24 bg-gray-100 rounded animate-pulse mx-auto" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <>
                {/* Filter bar */}
                <FilterBar
                  text={filterText}
                  onText={setFilterText}
                  type={filterType}
                  onType={setFilterType}
                  year={filterYear}
                  onYear={setFilterYear}
                  sortKey={sortKey}
                  onSortKey={setSortKey}
                  total={activities.length}
                  filtered={filteredActive.length}
                  uniqueYears={uniqueYears}
                />

                <div className="overflow-x-auto">
                  <table className={TIMETABLE_TABLE_CLASS}>
                    {sharedColgroup}
                    <thead>
                      <tr className="border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                        <th className="px-3 py-3 text-center">#</th>
                        <th className="px-3 py-3 text-center">Department</th>
                        <th className="px-3 py-3 text-center">Program</th>
                        <th className="px-3 py-3 text-center">Year</th>
                        <th className="px-3 py-3 text-center">Course ID</th>
                        <th className="px-3 py-3 text-center">Subject</th>
                        <th className="px-3 py-3 text-center">Type</th>
                        <th className="px-3 py-3 text-center whitespace-nowrap">
                          Credit (L-P-S)
                        </th>
                        <th className="px-3 py-3 text-center whitespace-nowrap">SG</th>
                        <th className="px-3 py-3 text-center">Group</th>
                        <th className="px-3 py-3 text-center">Pair</th>
                        <th className="px-3 py-3 text-center">Enroll</th>
                        <th className="px-3 py-3 text-center">Room</th>
                        <th className="px-3 py-3 text-center">Option</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {filteredActive.length === 0 ? (
                        <tr>
                          <td
                            colSpan={14}
                            className="px-3 py-12 text-center text-gray-400 text-sm"
                          >
                            {activities.length === 0
                              ? "No activities found in the uploaded file."
                              : "No activities match the current filters."}
                          </td>
                        </tr>
                      ) : (
                        displayedActive.map((act, idx) =>
                          renderActiveRow(act, idx),
                        )
                      )}
                    </tbody>
                  </table>
                  {hasMoreActive && !activeShowAll && (
                    <div className="px-6 py-3 border-t border-gray-100 flex items-center justify-between bg-white">
                      <span className="text-xs text-gray-400">
                        Showing {PAGE_SIZE} of {filteredActive.length}{" "}
                        activities
                      </span>
                      <button
                        onClick={() => setActiveShowAll(true)}
                        className="flex items-center gap-1.5 text-sm font-semibold text-accent-400 hover:text-accent-500"
                      >
                        View all {filteredActive.length} activities{" "}
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  {activeShowAll && hasMoreActive && (
                    <div className="px-6 py-3 border-t border-gray-100 flex items-center justify-end bg-white">
                      <button
                        onClick={() => setActiveShowAll(false)}
                        className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-gray-700"
                      >
                        <ChevronUp className="w-4 h-4" /> Collapse
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* Option modal (Time Only / Standing popup) */}
      {optionModal && (
        <OptionModal
          type={optionModal}
          activities={activities.filter((a) =>
            optionModal === "time_only"
              ? timeOnlySet.has(a.activity_id)
              : standingSet.has(a.activity_id),
          )}
          onClose={() => setOptionModal(null)}
        />
      )}

      {/* Locked Rooms modal */}
      {showLockedModal && (
        <LockedRoomsModal
          activities={activities}
          lockedRooms={lockedRooms}
          rooms={rooms}
          onClose={() => setShowLockedModal(false)}
        />
      )}

      {/* Confirm Solve modal */}
      {showConfirmSolve && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 p-6">
            <h3 className="text-lg font-bold text-gray-900 text-center mb-2">
              Start Solver
            </h3>
            <p className="text-sm text-gray-500 text-center mb-6">
              Are you sure you want to start the solver with{" "}
              <span className="font-semibold text-gray-700">
                {activities.length}
              </span>{" "}
              activities?
              {objective && (
                <>
                  <br />
                  Objective:{" "}
                  <span className="font-semibold text-gray-700">
                    {objective}
                  </span>
                </>
              )}
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => setShowConfirmSolve(false)}
                className="px-5 py-2 text-sm font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
              >
                No
              </button>
              <button
                onClick={handleConfirmSolve}
                className="px-5 py-2 text-sm font-semibold text-white bg-primary-500 hover:bg-primary-600 rounded-lg transition-colors"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}