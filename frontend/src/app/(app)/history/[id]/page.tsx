"use client";

import {
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import Navbar from "@/components/navbar";
import { schedulesApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import type { ScheduleDetail, ScheduleEntry, SolverStatus } from "@/types";

const MAX_SOLVE_SECONDS = 600; // 10-minute solver limit

const PREVIEW_COUNT = 20;

const DAYS_ORDER = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const DAY_BADGE: Record<string, string> = {
  Monday: "bg-yellow-100 text-yellow-800 border border-yellow-200",
  Tuesday: "bg-pink-100 text-pink-800 border border-pink-200",
  Wednesday: "bg-green-100 text-green-800 border border-green-200",
  Thursday: "bg-orange-100 text-orange-800 border border-orange-200",
  Friday: "bg-blue-100 text-blue-800 border border-blue-200",
  Saturday: "bg-purple-100 text-purple-800 border border-purple-200",
  Sunday: "bg-red-100 text-red-800 border border-red-200",
};

const DEPT_HEADER_COLORS = [
  "bg-blue-50",
  "bg-purple-50",
  "bg-amber-50",
  "bg-teal-50",
  "bg-rose-50",
  "bg-indigo-50",
  "bg-cyan-50",
  "bg-emerald-50",
];
const HISTORY_TABLE_CLASS =
  "w-full min-w-[114rem] table-fixed text-sm text-center";

function extractPrimaryDept(teacherName: string): string {
  const match = teacherName.match(/\(([^)]+)\)/);
  return match ? match[1] : "Unknown";
}

function extractAllDepts(teacherName: string): string[] {
  return [...teacherName.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
}

function exportCSV(entries: ScheduleEntry[], name: string) {
  const csvText = (value: string | null | undefined) =>
    `"${String(value ?? "").replace(/"/g, '""')}"`;
  const displayVenue = (entry: ScheduleEntry, field: "building" | "room") => {
    if (isTimeOnlyOrStanding(entry)) return "-";
    const raw = field === "building" ? entry.building : entry.room;
    return raw?.trim() || "-";
  };
  const headers = [
    "Department",
    "Program",
    "Year",
    "Course ID",
    "Subject (English)",
    "Type",
    "Credit",
    "L-P-S",
    "Subject Group",
    "Teacher",
    "Group",
    "Pair",
    "Day",
    "Time",
    "Building",
    "Room",
  ].join(",");
  const rows = entries.map((e) =>
    [
      csvText(e.department),
      csvText(e.program),
      csvText(e.year),
      e.course_id,
      csvText(e.subject_name_eng),
      e.type,
      e.credit ?? "",
      csvText(e.lps),
      csvText(e.subject_group),
      csvText(e.teacher_name),
      e.section,
      csvText(e.pair_group),
      e.day,
      e.time,
      csvText(displayVenue(e, "building")),
      csvText(displayVenue(e, "room")),
    ].join(","),
  );
  const csv = [headers, ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Helper: check if entry is Time Only or Standing
function isTimeOnlyOrStanding(e: ScheduleEntry): boolean {
  const room = String(e.room || "")
    .trim()
    .toLowerCase();
  const building = String(e.building || "")
    .trim()
    .toLowerCase();
  if (room === "time only" || room === "standing" || room === "unscheduled")
    return true;
  if (
    building === "time only" ||
    building === "standing" ||
    building === "unscheduled"
  )
    return true;
  if (room === "online" || building === "online") return true;
  return !room && !building;
}

function isUnscheduled(e: ScheduleEntry): boolean {
  const room = String(e.room || "")
    .trim()
    .toLowerCase();
  return room === "unscheduled";
}

/** Extract the actual course code from course_id like "05126702_2_Y4" → "05126702" */
function courseCode(courseId: string): string {
  return String(courseId || "").split("_")[0];
}

function splitTeacherDisplay(teacherText: string): string[] {
  return String(teacherText || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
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

// ── Sub-components ────────────────────────────────────────────────────────────

function TeacherCell({ teacher }: { teacher: string }) {
  const [expanded, setExpanded] = useState(false);

  if (!teacher) return <span className="text-gray-400 text-xs">—</span>;

  const teachers = splitTeacherDisplay(teacher);
  const isMultiple = teachers.length > 1;

  if (!isMultiple) {
    return (
      <div className="text-xs text-gray-400 mt-0.5 leading-relaxed text-center">
        {teacher}
      </div>
    );
  }

  return (
    <div
      className="text-xs text-gray-400 mt-0.5 cursor-pointer hover:text-gray-600 leading-relaxed text-center"
      onClick={() => setExpanded((v) => !v)}
    >
      {expanded ? (
        <div className="flex flex-col gap-0.5 items-center">
          {teachers.map((t, i) => (
            <span key={i}>{t.trim()}</span>
          ))}
          <span className="inline-flex items-center gap-0.5 text-primary-500 mt-0.5">
            <ChevronUp className="w-3 h-3" /> collapse
          </span>
        </div>
      ) : (
        <span className="inline-flex items-center justify-center gap-1">
          <span className="truncate max-w-[180px]">{teachers[0].trim()}</span>
          <span className="shrink-0 bg-gray-100 text-gray-500 rounded px-1 py-px text-[10px] font-medium">
            +{teachers.length - 1}
          </span>
          <ChevronDown className="w-3 h-3 shrink-0 text-gray-400" />
        </span>
      )}
    </div>
  );
}

function Colgroup({
  showDept,
  showProgram,
}: {
  showDept: boolean;
  showProgram: boolean;
}) {
  return (
    <colgroup>
      <col className="w-10" />
      {showDept && <col className="w-36" />}
      {showProgram && <col className="w-44" />}
      <col className="w-16" />
      <col className="w-36" />
      <col className="w-[24rem]" />
      <col className="w-22" />
      <col className="w-32" />
      <col className="w-24" />
      <col className="w-14" />
      <col className="w-14" />
      <col className="w-28" />
      <col className="w-28" />
      <col className="w-24" />
      <col className="w-24" />
    </colgroup>
  );
}

function TableHead({
  showDept,
  showProgram,
  color = "bg-gray-50",
}: {
  showDept: boolean;
  showProgram: boolean;
  color?: string;
}) {
  return (
    <thead>
      <tr
        className={`border-b border-gray-100 ${color} text-xs font-semibold text-gray-700 uppercase tracking-wide`}
      >
        <th className="px-3 py-3 text-center">#</th>
        {showDept && <th className="px-3 py-3 text-center">Department</th>}
        {showProgram && <th className="px-3 py-3 text-center">Program</th>}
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
        <th className="px-3 py-3 text-center">Day</th>
        <th className="px-3 py-3 text-center">Time</th>
        <th className="px-3 py-3 text-center">Building</th>
        <th className="px-3 py-3 text-center">Room</th>
      </tr>
    </thead>
  );
}

function EntryRows({
  entries,
  showDept,
  showProgram,
  offset,
}: {
  entries: ScheduleEntry[];
  showDept: boolean;
  showProgram: boolean;
  offset: number;
}) {
  return (
    <>
      {entries.map((e, idx) => {
        const isLab = e.type === "P";
        const dayCls =
          DAY_BADGE[e.day] ??
          "bg-gray-100 text-gray-700 border border-gray-200";
        const isSpecial = isTimeOnlyOrStanding(e);
        return (
          <tr
            key={e.id}
            className="hover:bg-gray-50 transition-colors animate-fade-in"
            style={{
              animationDelay: `${Math.min((offset + idx) * 20, 400)}ms`,
            }}
          >
            <td className="px-3 py-3 text-gray-400 text-xs tabular-nums text-center">
              {offset + idx + 1}
            </td>
            {showDept && (
              <td className="px-3 py-3 text-xs text-gray-500 text-center">
                {e.department || "—"}
              </td>
            )}
            {showProgram && (
              <td className="px-3 py-3 text-xs text-gray-500 text-center">
                <div className="max-w-[11rem] mx-auto whitespace-normal break-words leading-snug">
                  {e.program || "—"}
                </div>
              </td>
            )}
            <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap text-center">
              {e.year || "—"}
            </td>
            <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap text-center">
              {courseCode(e.course_id)}
            </td>
            <td className="px-3 py-3 text-center">
              <div className="max-w-[22rem] mx-auto whitespace-normal break-normal text-sm font-medium text-gray-800 leading-snug text-center">
                {e.subject_name_eng || "—"}
              </div>
              <TeacherCell teacher={e.teacher_name} />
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
              {e.credit !== null && e.credit !== undefined ? (
                <>
                  <span className="text-xs font-semibold text-gray-700">
                    {e.credit}
                  </span>
                  {e.lps && (
                    <span className="text-xs text-gray-400 font-mono ml-1">
                      ({e.lps})
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs text-gray-400">—</span>
              )}
            </td>
            <td className="px-3 py-3 text-center font-mono text-xs text-gray-600 whitespace-nowrap">
              {shortCodeDisplay(e.subject_group)}
            </td>
            <td className="px-3 py-3 text-center font-mono text-xs text-gray-600 whitespace-nowrap">
              {e.section}
            </td>
            <td className="px-3 py-3 text-center font-mono text-xs text-gray-600 whitespace-nowrap">
              {shortCodeDisplay(e.pair_group)}
            </td>
            {/* Day — badge */}
            <td className="px-3 py-3 text-center">
              {isSpecial && !e.day ? (
                <span className="text-xs text-gray-400">—</span>
              ) : (
                <span
                  className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                    dayCls,
                  )}
                >
                  {e.day}
                </span>
              )}
            </td>
            {/* Time */}
            <td className="px-3 py-3 text-xs text-gray-500 whitespace-nowrap font-mono text-center">
              {isSpecial && !e.time ? "—" : e.time}
            </td>
            {/* Building — show dash for Time Only / Standing */}
            <td className="px-3 py-3 font-mono text-xs text-gray-600 whitespace-nowrap text-center">
              {isSpecial ? "—" : e.building || "—"}
            </td>
            {/* Room — show badge for Time Only / Standing / Unscheduled */}
            <td className="px-3 py-3 font-mono text-xs text-gray-600 text-center">
              {isSpecial ? (
                <span
                  className={cn(
                    "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold",
                    e.room === "Standing" &&
                      "bg-amber-100 text-amber-700 border border-amber-200",
                    e.room === "Unscheduled" &&
                      "bg-red-100 text-red-700 border border-red-200",
                    e.room !== "Standing" &&
                      e.room !== "Unscheduled" &&
                      "bg-violet-100 text-violet-700 border border-violet-200",
                  )}
                >
                  {e.room === "Standing"
                    ? "Standing"
                    : e.room === "Unscheduled"
                      ? "Unscheduled"
                      : "Time Only"}
                </span>
              ) : (
                e.room || "—"
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}

// ── Section card (preview + "View All" button) ────────────────────────────────

interface SectionProps {
  title?: string;
  subtitle?: string;
  entries: ScheduleEntry[];
  showDept?: boolean;
  showProgram?: boolean;
  headerColor?: string;
  onViewAll: () => void;
  onExport?: () => void;
  searchQuery?: string;
  onSearchChange?: (v: string) => void;
}

function SectionTable({
  title,
  subtitle,
  entries,
  showDept = true,
  showProgram = false,
  headerColor,
  onViewAll,
  onExport,
  searchQuery,
  onSearchChange,
}: SectionProps) {
  const preview = entries.slice(0, PREVIEW_COUNT);
  const hasMore = entries.length > PREVIEW_COUNT;
  const colCount = 13 + (showDept ? 1 : 0) + (showProgram ? 1 : 0);

  return (
    <section className="card overflow-hidden">
      {/* Section header */}
      <div
        className={cn(
          "px-5 py-3.5 border-b border-gray-100 flex items-center gap-3",
          headerColor ?? "bg-gray-50",
        )}
      >
        {(title || subtitle) && (
          <div className="shrink-0">
            {title && (
              <h3 className="font-bold text-gray-800 text-sm">{title}</h3>
            )}
            {subtitle && (
              <p className="text-xs text-gray-400 mt-0.5">{subtitle}</p>
            )}
          </div>
        )}

        {onSearchChange !== undefined ? (
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery ?? ""}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search department, program, course, subject, teacher, room…"
              className="w-full pl-8 pr-8 py-1.5 text-sm border border-gray-200 rounded-lg bg-white/80 focus:outline-none focus:ring-2 focus:ring-accent-400/30 focus:border-accent-400"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {onExport && (
          <button
            onClick={onExport}
            className="flex items-center gap-1 text-xs text-gray-500 border border-gray-300 rounded-md px-2.5 py-1.5 hover:bg-white transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className={HISTORY_TABLE_CLASS}>
          <Colgroup showDept={showDept} showProgram={showProgram} />
          <TableHead
            showDept={showDept}
            showProgram={showProgram}
            color={headerColor}
          />
          <tbody className="divide-y divide-gray-50">
            {entries.length === 0 ? (
              <tr>
                <td
                  colSpan={colCount}
                  className="px-3 py-10 text-center text-gray-400 text-sm"
                >
                  No entries found.
                </td>
              </tr>
            ) : (
              <EntryRows
                entries={preview}
                showDept={showDept}
                showProgram={showProgram}
                offset={0}
              />
            )}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between bg-white">
          <span className="text-xs text-gray-400">
            Showing {PREVIEW_COUNT} of {entries.length} entries
          </span>
          <button
            onClick={onViewAll}
            className="flex items-center gap-1.5 text-sm font-semibold text-accent-400 hover:text-accent-500 transition-colors"
          >
            View all {entries.length} entries
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      )}
    </section>
  );
}

// ── Full-list modal ────────────────────────────────────────────────────────────

interface ModalState {
  title: string;
  entries: ScheduleEntry[];
  showDept: boolean;
  showProgram: boolean;
}

function FullModal({
  title,
  entries,
  showDept,
  showProgram,
  onClose,
}: ModalState & { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 backdrop-blur-sm p-4 pt-12"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-[122rem] mb-12 flex flex-col"
        style={{ maxHeight: "calc(100vh - 6rem)" }}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 rounded-t-2xl shrink-0">
          <div>
            <h2 className="font-bold text-gray-800">{title}</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              {entries.length} {entries.length === 1 ? "entry" : "entries"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                exportCSV(entries, title);
              }}
              className="flex items-center gap-1 text-xs text-gray-500 border border-gray-300 rounded-md px-2.5 py-1.5 hover:bg-gray-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-700 transition-colors p-1.5 rounded-lg hover:bg-gray-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto overflow-x-auto flex-1">
          <table className={HISTORY_TABLE_CLASS}>
            <Colgroup showDept={showDept} showProgram={showProgram} />
            <TableHead showDept={showDept} showProgram={showProgram} />
            <tbody className="divide-y divide-gray-50">
              <EntryRows
                entries={entries}
                showDept={showDept}
                showProgram={showProgram}
                offset={0}
              />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Room Detail Modal (per-day breakdown) ────────────────────────────────────

function RoomDetailModal({
  building,
  room,
  entries,
  onClose,
}: {
  building: string;
  room: string;
  entries: ScheduleEntry[];
  onClose: () => void;
}) {
  // Group entries by day
  const byDay: Record<string, ScheduleEntry[]> = {};
  for (const e of entries) {
    if (!byDay[e.day]) byDay[e.day] = [];
    byDay[e.day].push(e);
  }
  const days = DAYS_ORDER.filter((d) => byDay[d]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[80vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 shrink-0">
          <div>
            <h2 className="font-bold text-gray-800">
              {building} — {room}
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">
              {entries.length} total usages across {days.length} days
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 transition-colors p-1.5 rounded-lg hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">
          {days.map((day) => {
            const dayEntries = byDay[day];
            const dayCls =
              DAY_BADGE[day] ??
              "bg-gray-100 text-gray-700 border border-gray-200";
            return (
              <div key={day}>
                <div className="flex items-center gap-2 mb-2">
                  <span
                    className={cn(
                      "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                      dayCls,
                    )}
                  >
                    {day}
                  </span>
                  <span className="text-xs text-gray-500">
                    {dayEntries.length}{" "}
                    {dayEntries.length === 1 ? "usage" : "usages"}
                  </span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 font-semibold uppercase tracking-wide">
                        <th className="px-3 py-2 text-center">Time</th>
                        <th className="px-3 py-2 text-center">Course ID</th>
                        <th className="px-3 py-2 text-left">Subject</th>
                        <th className="px-3 py-2 text-center">Type</th>
                        <th className="px-3 py-2 text-center">Group</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {dayEntries
                        .sort((a, b) => a.time.localeCompare(b.time))
                        .map((e, i) => (
                          <tr key={i} className="hover:bg-gray-50">
                            <td className="px-3 py-2 text-center font-mono text-gray-600">
                              {e.time}
                            </td>
                            <td className="px-3 py-2 text-center font-mono text-gray-600">
                              {courseCode(e.course_id)}
                            </td>
                            <td className="px-3 py-2 text-left text-gray-700">
                              {e.subject_name_eng}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <span
                                className={cn(
                                  "px-1.5 py-0.5 rounded text-[10px] font-semibold",
                                  e.type === "P"
                                    ? "bg-orange-100 text-orange-700"
                                    : "bg-blue-100 text-blue-700",
                                )}
                              >
                                {e.type === "P" ? "Lab" : "Lec"}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-center font-mono text-gray-600">
                              {e.section}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ScheduleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";

  const [schedule, setSchedule] = useState<ScheduleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDay, setFilterDay] = useState("");
  const [filterType, setFilterType] = useState("");
  const [sortDayOrder, setSortDayOrder] = useState<"asc" | "desc">("asc");
  // Admin per-section search
  const [searchByCourse, setSearchByCourse] = useState("");
  const [searchBySchedule, setSearchBySchedule] = useState("");
  const [deptSearches, setDeptSearches] = useState<Record<string, string>>({});
  // Room utilization filters
  const [roomSearch, setRoomSearch] = useState("");
  const [roomFilterDay, setRoomFilterDay] = useState("");
  const [roomFilterBuilding, setRoomFilterBuilding] = useState("");
  const [roomSortBy, setRoomSortBy] = useState<"count" | "building">("count");
  const [roomShowAll, setRoomShowAll] = useState(false);
  // Room usage by day sort
  const [dayUsageSortOrder, setDayUsageSortOrder] = useState<"day" | "count">(
    "day",
  );
  // Room detail modal
  const [roomDetail, setRoomDetail] = useState<{
    building: string;
    room: string;
  } | null>(null);

  // Elapsed time ticker for PROCESSING status
  const [elapsed, setElapsed] = useState(0);
  const pollRef = useRef<ReturnType<typeof setInterval>>(null);
  const tickRef = useRef<ReturnType<typeof setInterval>>(null);

  const fetchSchedule = useCallback(() => {
    schedulesApi
      .get(id)
      .then((res) => setSchedule(res.data))
      .catch(() => toast.error("Failed to load schedule"))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule]);

  useEffect(() => {
    if (schedule?.status === "PROCESSING") {
      pollRef.current = setInterval(fetchSchedule, 5000);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [schedule?.status, fetchSchedule]);

  useEffect(() => {
    if (schedule?.status === "PROCESSING" && schedule.started_at) {
      const startMs = new Date(schedule.started_at).getTime();
      const tick = () => setElapsed(Math.floor((Date.now() - startMs) / 1000));
      tick();
      tickRef.current = setInterval(tick, 1000);
    } else {
      setElapsed(0);
    }
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [schedule?.status, schedule?.started_at]);

  const handlePublish = async () => {
    if (!schedule) return;
    setPublishing(true);
    try {
      const res = await schedulesApi.publish(id);
      setSchedule((prev) =>
        prev ? { ...prev, published: res.data.published } : prev,
      );
      toast.success(
        res.data.published ? "Schedule published" : "Schedule unpublished",
      );
    } catch {
      toast.error("Failed to update publish status");
    } finally {
      setPublishing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <Navbar active="history" />
        <main className="flex-1 p-6 max-w-[122rem] mx-auto w-full">
          <div className="bg-white rounded-2xl px-5 py-3 shadow-sm mb-6 h-12 animate-pulse" />
          <div className="card overflow-hidden">
            <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-100">
              <div className="h-4 w-32 bg-gray-200 rounded animate-pulse" />
            </div>
            <table className="w-full text-sm text-center">
              <tbody>
                {[...Array(8)].map((_, i) => (
                  <tr key={i} className="border-b border-gray-50">
                    <td className="px-3 py-3">
                      <div className="h-4 w-4 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-24 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-40 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-5 w-14 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-8 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-5 w-16 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-20 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-10 bg-gray-100 rounded animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-4 w-12 bg-gray-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </main>
      </div>
    );
  }

  if (!schedule) return null;

  const entries = schedule.entries;

  // ── Search helper ─────────────────────────────────────────────────────────
  const applySearch = (list: ScheduleEntry[], q: string) => {
    if (!q.trim()) return list;
    const lq = q.toLowerCase();
    return list.filter(
      (e) =>
        e.course_id.toLowerCase().includes(lq) ||
        e.subject_name_eng.toLowerCase().includes(lq) ||
        e.teacher_name.toLowerCase().includes(lq) ||
        e.department.toLowerCase().includes(lq) ||
        (e.program || "").toLowerCase().includes(lq) ||
        (e.year || "").toLowerCase().includes(lq) ||
        String(e.credit ?? "").includes(lq) ||
        (e.subject_group || "").toLowerCase().includes(lq) ||
        (e.pair_group || "").toLowerCase().includes(lq) ||
        e.day.toLowerCase().includes(lq) ||
        e.time.toLowerCase().includes(lq) ||
        e.building.toLowerCase().includes(lq) ||
        e.room.toLowerCase().includes(lq),
    );
  };

  // ── Room utilization (admin) — exclude Time Only and Standing ─────────────
  const roomEntries = entries.filter((e) => !isTimeOnlyOrStanding(e));

  const roomUsageMap: Record<
    string,
    {
      building: string;
      room: string;
      count: number;
      days: Set<string>;
      dayCount: Record<string, number>;
    }
  > = {};
  for (const e of roomEntries) {
    const key = `${e.building}||${e.room}`;
    if (!roomUsageMap[key])
      roomUsageMap[key] = {
        building: e.building || "—",
        room: e.room || "—",
        count: 0,
        days: new Set(),
        dayCount: {},
      };
    roomUsageMap[key].count++;
    if (e.day) {
      roomUsageMap[key].days.add(e.day);
      roomUsageMap[key].dayCount[e.day] =
        (roomUsageMap[key].dayCount[e.day] || 0) + 1;
    }
  }
  const roomUsage = Object.values(roomUsageMap)
    .map((r) => ({
      building: r.building,
      room: r.room,
      count: r.count,
      days: DAYS_ORDER.filter((d) => r.days.has(d)),
      dayCount: r.dayCount,
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.building.localeCompare(b.building) ||
        a.room.localeCompare(b.room),
    );

  const usageByDay = DAYS_ORDER.map((day) => {
    const rooms = new Set(
      roomEntries
        .filter((e) => e.day === day)
        .map((e) => `${e.building}||${e.room}`),
    );
    return { day, count: rooms.size };
  }).filter((d) => d.count > 0);

  // ── Room utilization filtered / sorted ────────────────────────────────────
  const uniqueBuildings = [...new Set(roomUsage.map((r) => r.building))].sort();
  const totalRoomEntries = roomEntries.length;

  const filteredRoomUsage = roomUsage
    .filter((r) => (roomFilterDay ? r.days.includes(roomFilterDay) : true))
    .filter((r) =>
      roomFilterBuilding ? r.building === roomFilterBuilding : true,
    )
    .filter((r) => {
      if (!roomSearch.trim()) return true;
      const q = roomSearch.toLowerCase();
      return (
        r.building.toLowerCase().includes(q) || r.room.toLowerCase().includes(q)
      );
    })
    .sort((a, b) =>
      roomSortBy === "count"
        ? b.count - a.count ||
          a.building.localeCompare(b.building) ||
          a.room.localeCompare(b.room)
        : a.building.localeCompare(b.building) || a.room.localeCompare(b.room),
    );
  const roomPreview = roomShowAll
    ? filteredRoomUsage
    : filteredRoomUsage.slice(0, PREVIEW_COUNT);
  const hasMoreRooms = !roomShowAll && filteredRoomUsage.length > PREVIEW_COUNT;

  const sortedUsageByDay = [...usageByDay].sort((a, b) =>
    dayUsageSortOrder === "day"
      ? DAYS_ORDER.indexOf(a.day) - DAYS_ORDER.indexOf(b.day)
      : b.count - a.count,
  );

  // ── Unscheduled entries (shown as warning) ─────────────────────────────
  const unscheduledEntries = entries.filter((e) => isUnscheduled(e));
  const scheduledEntries = entries.filter((e) => !isUnscheduled(e));

  // ── Admin sorted lists ────────────────────────────────────────────────────
  const entriesByCourse = [...scheduledEntries].sort((a, b) =>
    a.course_id.localeCompare(b.course_id),
  );
  const filteredByCourse = applySearch(entriesByCourse, searchByCourse);

  const entriesBySchedule = [...scheduledEntries].sort((a, b) => {
    const dayA =
      DAYS_ORDER.indexOf(a.day) === -1
        ? DAYS_ORDER.length
        : DAYS_ORDER.indexOf(a.day);
    const dayB =
      DAYS_ORDER.indexOf(b.day) === -1
        ? DAYS_ORDER.length
        : DAYS_ORDER.indexOf(b.day);
    const dayDiff = dayA - dayB;
    return dayDiff !== 0 ? dayDiff : (a.time ?? "").localeCompare(b.time ?? "");
  });
  const filteredBySchedule = applySearch(entriesBySchedule, searchBySchedule);

  // Department groups (exclude unscheduled)
  const deptGroupsMap: Record<string, ScheduleEntry[]> = {};
  for (const e of scheduledEntries) {
    const dept = e.department || extractPrimaryDept(e.teacher_name);
    if (!deptGroupsMap[dept]) deptGroupsMap[dept] = [];
    deptGroupsMap[dept].push(e);
  }
  const deptGroups = Object.entries(deptGroupsMap).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  // ── User entries ──────────────────────────────────────────────────────────
  const userProgram = user?.program ?? "";
  const userDept = user?.department ?? "";
  const deptFiltered = (() => {
    const key = userProgram || userDept;
    if (!key) return entries;
    const matched = entries.filter((e) => {
      const depts = extractAllDepts(e.teacher_name);
      return (
        (e.program || "").toLowerCase().includes(key.toLowerCase()) ||
        depts.some(
          (d) =>
            d.toLowerCase().includes(key.toLowerCase()) ||
            key.toLowerCase().includes(d.toLowerCase()),
        ) ||
        e.department.toLowerCase().includes(key.toLowerCase())
      );
    });
    return matched.length > 0 ? matched : entries;
  })();

  const activeUserEntries = deptFiltered
    .filter((e) => (filterDay ? e.day === filterDay : true))
    .filter((e) => (filterType ? e.type === filterType : true))
    .filter((e) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        e.course_id.toLowerCase().includes(q) ||
        e.subject_name_eng.toLowerCase().includes(q) ||
        e.teacher_name.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        (e.program || "").toLowerCase().includes(q) ||
        (e.year || "").toLowerCase().includes(q) ||
        String(e.credit ?? "").includes(q) ||
        e.day.toLowerCase().includes(q) ||
        e.time.toLowerCase().includes(q) ||
        e.building.toLowerCase().includes(q) ||
        e.room.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aSpecial = isTimeOnlyOrStanding(a) ? 1 : 0;
      const bSpecial = isTimeOnlyOrStanding(b) ? 1 : 0;
      if (aSpecial !== bSpecial) return aSpecial - bSpecial;
      const dayA = DAYS_ORDER.indexOf(a.day) === -1 ? DAYS_ORDER.length : DAYS_ORDER.indexOf(a.day);
      const dayB = DAYS_ORDER.indexOf(b.day) === -1 ? DAYS_ORDER.length : DAYS_ORDER.indexOf(b.day);
      const diff = dayA - dayB;
      if (diff !== 0) return sortDayOrder === "asc" ? diff : -diff;
      return a.time.localeCompare(b.time);
    });

  // Room detail entries
  const roomDetailEntries = roomDetail
    ? entries.filter(
        (e) =>
          e.building === roomDetail.building &&
          e.room === roomDetail.room &&
          !isTimeOnlyOrStanding(e),
      )
    : [];

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar active="history" />

      {modal && (
        <FullModal
          title={modal.title}
          entries={modal.entries}
          showDept={modal.showDept}
          showProgram={modal.showProgram}
          onClose={() => setModal(null)}
        />
      )}

      {roomDetail && (
        <RoomDetailModal
          building={roomDetail.building}
          room={roomDetail.room}
          entries={roomDetailEntries}
          onClose={() => setRoomDetail(null)}
        />
      )}

      <main className="flex-1 p-6 max-w-[122rem] mx-auto w-full animate-fade-in">
        {/* ── Header bar ────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between mb-6 bg-white rounded-2xl px-5 py-3 shadow-sm gap-4 flex-wrap">
          <p className="text-sm font-semibold text-gray-700 truncate min-w-0">
            {schedule.name}
          </p>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => exportCSV(entries, schedule.name)}
              disabled={schedule.status === "PROCESSING"}
              className={cn(
                "flex items-center gap-1.5 text-sm border rounded-lg px-3 py-1.5 transition-colors",
                schedule.status === "PROCESSING"
                  ? "text-gray-400 border-gray-100 bg-gray-50 cursor-not-allowed"
                  : "text-gray-600 border-gray-200 hover:bg-gray-50",
              )}
            >
              <Download className="w-4 h-4" />
              Export All
            </button>
            {isAdmin && (
              <button
                onClick={handlePublish}
                disabled={publishing || schedule.status === "PROCESSING"}
                className={cn(
                  "text-white text-sm font-semibold px-4 py-1.5 rounded-lg transition-colors",
                  schedule.status === "PROCESSING"
                    ? "bg-gray-300 cursor-not-allowed"
                    : schedule.published
                      ? "bg-gray-400 hover:bg-gray-500"
                      : "bg-green-500 hover:bg-green-600",
                )}
              >
                {publishing
                  ? "…"
                  : schedule.published
                    ? "Unpublish"
                    : "Publish"}
              </button>
            )}
            <button
              onClick={() => router.back()}
              className="bg-red-500 hover:bg-red-600 text-white text-sm font-semibold px-4 py-1.5 rounded-lg transition-colors"
            >
              Close
            </button>
          </div>
        </div>

        {/* ── Solver Info Card ──────────────────────────────────────────── */}
        {isAdmin && (
          <div className="mb-6 card overflow-hidden animate-fade-in">
            <div className="px-5 py-4 flex flex-wrap items-center gap-x-8 gap-y-3">
              {/* Status */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">
                  Status
                </span>
                <span
                  className={cn(
                    "text-xs font-bold px-2.5 py-1 rounded-lg",
                    schedule.status === "PROCESSING" &&
                      "text-orange-700 bg-orange-100 border border-orange-200",
                    schedule.status === "COMPLETE" &&
                      "text-green-700 bg-green-100 border border-green-200",
                    schedule.status === "FAILED" &&
                      "text-red-700 bg-red-100 border border-red-200",
                  )}
                >
                  {schedule.status === "PROCESSING" && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-orange-500" />
                      </span>
                      Processing
                    </span>
                  )}
                  {schedule.status === "COMPLETE" && "Complete"}
                  {schedule.status === "FAILED" && "Failed"}
                </span>
              </div>

              {schedule.solver_status && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">
                    Solver
                  </span>
                  <span
                    className={cn(
                      "text-xs font-bold px-2.5 py-1 rounded-lg",
                      schedule.solver_status === "OPTIMAL" &&
                        "text-emerald-700 bg-emerald-100 border border-emerald-200",
                      schedule.solver_status === "FEASIBLE" &&
                        "text-purple-700 bg-purple-100 border border-purple-200",
                      schedule.solver_status === "INFEASIBLE" &&
                        "text-red-600 bg-red-100 border border-red-200",
                      (schedule.solver_status === "UNKNOWN" ||
                        schedule.solver_status === "MODEL_INVALID" ||
                        schedule.solver_status === "ERROR") &&
                        "text-gray-600 bg-gray-100 border border-gray-200",
                    )}
                  >
                    {schedule.solver_status}
                  </span>
                </div>
              )}

              {schedule.gap_percentage != null && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">
                    Gap
                  </span>
                  <span
                    className={cn(
                      "text-xs font-bold px-2.5 py-1 rounded-lg",
                      schedule.gap_percentage === 0 &&
                        "text-emerald-700 bg-emerald-100 border border-emerald-200",
                      schedule.gap_percentage > 0 && schedule.gap_percentage <= 5 &&
                        "text-blue-700 bg-blue-100 border border-blue-200",
                      schedule.gap_percentage > 5 && schedule.gap_percentage <= 30 &&
                        "text-amber-700 bg-amber-100 border border-amber-200",
                      schedule.gap_percentage > 30 &&
                        "text-red-600 bg-red-100 border border-red-200",
                    )}
                  >
                    {schedule.gap_percentage}%
                  </span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-gray-400" />
                {schedule.status === "PROCESSING" ? (
                  <span className="text-xs font-mono text-orange-600 tabular-nums">
                    {Math.floor(elapsed / 60)}:
                    {String(elapsed % 60).padStart(2, "0")} elapsed
                  </span>
                ) : schedule.solve_time_seconds != null ? (
                  <span className="text-xs font-mono text-gray-600 tabular-nums">
                    {schedule.solve_time_seconds < 60
                      ? `${schedule.solve_time_seconds.toFixed(1)}s`
                      : (() => { const totalSec = Math.round(schedule.solve_time_seconds); const m = Math.floor(totalSec / 60); const s = totalSec % 60; return s === 0 ? `${m}m` : `${m}m ${s}s`; })()}
                  </span>
                ) : (
                  <span className="text-xs text-gray-400">—</span>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <span className="text-xs text-gray-500">
                  <span className="font-semibold text-gray-700">
                    {entries.length}
                  </span>{" "}
                  entries
                </span>
                {unscheduledEntries.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-md">
                    {unscheduledEntries.length} unscheduled
                  </span>
                )}
              </div>
            </div>

            {schedule.status === "PROCESSING" && (
              <div className="h-1.5 bg-gray-100">
                <div
                  className="h-full bg-gradient-to-r from-orange-400 to-primary-500 rounded-r-full transition-all duration-1000"
                  style={{
                    width: `${Math.min((elapsed / MAX_SOLVE_SECONDS) * 100, 100)}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* ── Content ───────────────────────────────────────────────────── */}
        {entries.length === 0 ? (
          <div className="card p-12 text-center text-sm">
            {schedule.status === "PROCESSING" ? (
              <div className="flex flex-col items-center gap-3">
                <div className="relative flex h-4 w-4">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-4 w-4 bg-orange-500" />
                </div>
                <p className="text-orange-600 font-medium">
                  Solver is processing…
                </p>
                <p className="text-gray-400 text-xs">
                  This page will update automatically when results are ready.
                </p>
              </div>
            ) : schedule.status === "FAILED" ? (
              <div className="space-y-2">
                <p className="text-red-500">
                  Solver failed
                  {schedule.solver_status ? ` (${schedule.solver_status})` : ""}
                  . No entries generated.
                </p>
                {schedule.error_message && (
                  <pre className="text-xs text-red-400 bg-red-50 border border-red-200 rounded p-3 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                    {schedule.error_message}
                  </pre>
                )}
              </div>
            ) : (
              <p className="text-gray-400">No schedule entries found.</p>
            )}
          </div>
        ) : isAdmin ? (
          <div className="space-y-8">
            {/* 0. Unscheduled Warning */}
            {unscheduledEntries.length > 0 && (
              <div className="space-y-3">
                <div className="bg-red-50 border border-red-200 rounded-xl p-5">
                  <div className="flex items-start gap-3">
                    <div className="shrink-0 w-8 h-8 rounded-full bg-red-100 flex items-center justify-center">
                      <span className="text-red-600 text-lg font-bold">!</span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold text-red-800 text-sm">
                        {unscheduledEntries.length} Unscheduled{" "}
                        {unscheduledEntries.length === 1 ? "Course" : "Courses"}
                      </h3>
                      <p className="text-xs text-red-600 mt-1 leading-relaxed">
                        The following courses could not be scheduled within the
                        available 37.5 hours/week (08:30–17:00, Mon–Fri). This
                        is typically caused by a{" "}
                        <strong>teacher overload</strong> — the teacher&apos;s
                        total assigned hours exceed the weekly time capacity.
                        These courses may need to be arranged as out-of-schedule
                        sessions (e.g. after 17:00) or reassigned to another
                        instructor.
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead>
                        <tr className="border-b border-red-200 text-xs font-semibold text-red-700 uppercase tracking-wide">
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Course ID</th>
                          <th className="px-3 py-2">Subject</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2">Section</th>
                          <th className="px-3 py-2">Teacher</th>
                          <th className="px-3 py-2">Department</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100">
                        {unscheduledEntries.map((e, i) => (
                          <tr key={e.id} className="hover:bg-red-100/50">
                            <td className="px-3 py-2 text-xs text-red-400 tabular-nums">
                              {i + 1}
                            </td>
                            <td className="px-3 py-2 text-xs font-mono text-red-800">
                              {courseCode(e.course_id)}
                            </td>
                            <td className="px-3 py-2 text-xs text-red-700">
                              {e.subject_name_eng}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={cn(
                                  "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold",
                                  e.type === "P"
                                    ? "bg-orange-100 text-orange-700"
                                    : "bg-blue-100 text-blue-700",
                                )}
                              >
                                {e.type === "P" ? "Lab" : "Lecture"}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-xs font-mono text-red-600">
                              {e.section}
                            </td>
                            <td className="px-3 py-2 text-xs text-red-600 max-w-[20rem] truncate">
                              {e.teacher_name || "—"}
                            </td>
                            <td className="px-3 py-2 text-xs text-red-500 whitespace-nowrap">
                              {e.department || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 1. By Course ID */}
            <div className="space-y-3">
              <div className="text-center py-2">
                <h2 className="text-lg font-bold text-gray-800">
                  By Course ID
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Sorted by Course ID · {entriesByCourse.length} total entries
                </p>
              </div>
              <SectionTable
                entries={filteredByCourse}
                showDept={true}
                showProgram={true}
                headerColor="bg-violet-50"
                searchQuery={searchByCourse}
                onSearchChange={setSearchByCourse}
                onViewAll={() =>
                  setModal({
                    title: "By Course ID — Full List",
                    entries: filteredByCourse,
                    showDept: true,
                    showProgram: true,
                  })
                }
                onExport={() =>
                  exportCSV(filteredByCourse, `${schedule.name} — By Course ID`)
                }
              />
            </div>

            {/* 2. By Schedule */}
            <div className="space-y-3">
              <div className="text-center py-2">
                <h2 className="text-lg font-bold text-gray-800">By Schedule</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Sorted by Day &amp; Time · {entriesBySchedule.length} total
                  entries
                </p>
              </div>
              <SectionTable
                entries={filteredBySchedule}
                showDept={true}
                showProgram={true}
                headerColor="bg-pink-50"
                searchQuery={searchBySchedule}
                onSearchChange={setSearchBySchedule}
                onViewAll={() =>
                  setModal({
                    title: "By Schedule (Day & Time) — Full List",
                    entries: filteredBySchedule,
                    showDept: true,
                    showProgram: true,
                  })
                }
                onExport={() =>
                  exportCSV(
                    filteredBySchedule,
                    `${schedule.name} — By Schedule`,
                  )
                }
              />
            </div>

            {/* 3. By Department */}
            <div className="space-y-3">
              <div className="text-center py-2">
                <h2 className="text-lg font-bold text-gray-800">
                  By Department
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {deptGroups.length}{" "}
                  {deptGroups.length === 1 ? "department" : "departments"} ·{" "}
                  {entries.length} total entries
                </p>
              </div>
              {deptGroups.map(([dept, deptEntries], i) => {
                const deptQ = deptSearches[dept] ?? "";
                const filteredDept = applySearch(deptEntries, deptQ);
                return (
                  <SectionTable
                    key={dept}
                    title={dept}
                    entries={filteredDept}
                    showDept={true}
                    showProgram={true}
                    headerColor={
                      DEPT_HEADER_COLORS[i % DEPT_HEADER_COLORS.length]
                    }
                    searchQuery={deptQ}
                    onSearchChange={(v) =>
                      setDeptSearches((prev) => ({ ...prev, [dept]: v }))
                    }
                    onViewAll={() =>
                      setModal({
                        title: `${dept} — Full List`,
                        entries: filteredDept,
                        showDept: true,
                        showProgram: true,
                      })
                    }
                    onExport={() =>
                      exportCSV(filteredDept, `${schedule.name} — ${dept}`)
                    }
                  />
                );
              })}
            </div>

            {/* 4. Room Utilization */}
            <div className="space-y-3">
              <div className="text-center py-2">
                <h2 className="text-lg font-bold text-gray-800">
                  Room Utilization
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {filteredRoomUsage.length}{" "}
                  {filteredRoomUsage.length === 1 ? "room" : "rooms"} used
                  {filteredRoomUsage.length !== roomUsage.length && (
                    <> · {roomUsage.length} total</>
                  )}
                </p>
              </div>
              <div className="card overflow-hidden">
                {/* Filter bar */}
                <div className="px-5 py-3.5 border-b border-gray-100 bg-orange-50 flex items-center gap-3">
                  <select
                    value={roomFilterDay}
                    onChange={(e) => setRoomFilterDay(e.target.value)}
                    className="px-3 py-1.5 text-xs text-gray-700 bg-white border border-gray-200 rounded-lg focus:outline-none cursor-pointer shrink-0"
                  >
                    <option value="">All Days</option>
                    {DAYS_ORDER.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select
                    value={roomFilterBuilding}
                    onChange={(e) => setRoomFilterBuilding(e.target.value)}
                    className="px-3 py-1.5 text-xs text-gray-700 bg-white border border-gray-200 rounded-lg focus:outline-none cursor-pointer shrink-0"
                  >
                    <option value="">All Buildings</option>
                    {uniqueBuildings.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
                    <input
                      type="text"
                      value={roomSearch}
                      onChange={(e) => setRoomSearch(e.target.value)}
                      placeholder="Search building or room…"
                      className="w-full pl-8 pr-8 py-1.5 text-sm border border-gray-200 rounded-lg bg-white/80 focus:outline-none focus:ring-2 focus:ring-accent-400/30 focus:border-accent-400"
                    />
                    {roomSearch && (
                      <button
                        onClick={() => setRoomSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => {
                      setRoomSearch("");
                      setRoomFilterDay("");
                      setRoomFilterBuilding("");
                      setRoomSortBy("count");
                      setRoomShowAll(false);
                    }}
                    className="flex items-center gap-1 text-xs text-red-500 hover:text-red-600 font-medium whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                  <button
                    onClick={() => {
                      const headers = [
                        "#",
                        "Building",
                        "Room",
                        "Times Used",
                        "Utilization Rate",
                        "Days Used",
                      ].join(",");
                      const rows = filteredRoomUsage.map((r, i) =>
                        [
                          i + 1,
                          r.building,
                          r.room,
                          r.count,
                          totalRoomEntries > 0
                            ? `${((r.count / totalRoomEntries) * 100).toFixed(1)}%`
                            : "0.0%",
                          `"${r.days.join("; ")}"`,
                        ].join(","),
                      );
                      const csv = [headers, ...rows].join("\n");
                      const blob = new Blob([csv], { type: "text/csv" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${schedule.name} — Room Utilization.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="flex items-center gap-1 text-xs text-gray-500 border border-gray-300 rounded-md px-2.5 py-1.5 hover:bg-white transition-colors shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export
                  </button>
                </div>

                {/* Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-center">
                    <thead>
                      <tr className="border-b border-gray-100 bg-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                        <th className="px-4 py-3 text-center">#</th>
                        <th className="px-4 py-3 text-center">Building</th>
                        <th className="px-4 py-3 text-center">Room</th>
                        <th className="px-4 py-3 text-center">Times Used</th>
                        <th className="px-4 py-3 text-center">
                          Utilization Rate
                        </th>
                        <th className="px-4 py-3 text-center">Days Used</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {filteredRoomUsage.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="px-4 py-10 text-center text-gray-400 text-sm"
                          >
                            No rooms found.
                          </td>
                        </tr>
                      ) : (
                        roomPreview.map((r, idx) => (
                          <tr
                            key={`${r.building}-${r.room}`}
                            className="hover:bg-orange-50/50 transition-colors animate-fade-in cursor-pointer"
                            style={{
                              animationDelay: `${idx >= PREVIEW_COUNT ? (idx - PREVIEW_COUNT) * 25 : 0}ms`,
                            }}
                            onClick={() =>
                              setRoomDetail({
                                building: r.building,
                                room: r.room,
                              })
                            }
                          >
                            <td className="px-4 py-3 text-gray-400 text-xs tabular-nums text-center">
                              {idx + 1}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-gray-600 whitespace-nowrap text-center">
                              {r.building}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-gray-600 text-center">
                              {r.room}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-accent-400/10 text-accent-400 text-xs font-bold tabular-nums">
                                {r.count}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {(() => {
                                const pct =
                                  totalRoomEntries > 0
                                    ? (r.count / totalRoomEntries) * 100
                                    : 0;
                                return (
                                  <div className="flex flex-col items-center gap-1">
                                    <span className="text-xs font-semibold text-gray-700 tabular-nums">
                                      {pct.toFixed(1)}%
                                    </span>
                                    <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-accent-400 rounded-full"
                                        style={{
                                          width: `${Math.min(pct, 100)}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <div className="flex flex-wrap gap-1 justify-center">
                                {r.days.map((day) => (
                                  <span
                                    key={day}
                                    className={cn(
                                      "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                                      DAY_BADGE[day] ??
                                        "bg-gray-100 text-gray-700 border border-gray-200",
                                    )}
                                  >
                                    {day}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {hasMoreRooms && (
                  <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between bg-white">
                    <span className="text-xs text-gray-400">
                      Showing {PREVIEW_COUNT} of {filteredRoomUsage.length}{" "}
                      rooms
                    </span>
                    <button
                      onClick={() => setRoomShowAll(true)}
                      className="flex items-center gap-1.5 text-sm font-semibold text-accent-400 hover:text-accent-500 transition-colors"
                    >
                      View all {filteredRoomUsage.length} rooms
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 5. Room Usage by Day */}
            <div className="space-y-3">
              <div className="text-center py-2">
                <h2 className="text-lg font-bold text-gray-800">
                  Room Usage by Day
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Unique rooms scheduled per day
                </p>
              </div>
              <div className="card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-gray-100 bg-teal-50 flex items-center gap-3">
                  <select
                    value={dayUsageSortOrder}
                    onChange={(e) =>
                      setDayUsageSortOrder(e.target.value as "day" | "count")
                    }
                    className="px-3 py-1.5 text-xs text-gray-700 bg-white border border-gray-200 rounded-lg focus:outline-none cursor-pointer shrink-0"
                  >
                    <option value="day">Sort by Day</option>
                    <option value="count">Sort by Count</option>
                  </select>
                  <div className="flex-1" />
                  <button
                    onClick={() => {
                      const headers = ["Day", "Rooms Used"].join(",");
                      const rows = sortedUsageByDay.map(({ day, count }) =>
                        [day, count].join(","),
                      );
                      const csv = [headers, ...rows].join("\n");
                      const blob = new Blob([csv], { type: "text/csv" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${schedule.name} — Room Usage by Day.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="flex items-center gap-1 text-xs text-gray-500 border border-gray-300 rounded-md px-2.5 py-1.5 hover:bg-white transition-colors shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-center">
                    <colgroup>
                      <col className="w-1/2" />
                      <col className="w-1/2" />
                    </colgroup>
                    <thead>
                      <tr className="border-b border-teal-100 bg-teal-50 text-xs font-semibold text-teal-700 uppercase tracking-wide">
                        <th className="px-4 py-3 text-center">Day</th>
                        <th className="px-4 py-3 text-center">Rooms Used</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {sortedUsageByDay.map(({ day, count }) => (
                        <tr
                          key={day}
                          className="hover:bg-teal-50/40 transition-colors"
                        >
                          <td className="px-4 py-3 text-center">
                            <span
                              className={cn(
                                "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap",
                                DAY_BADGE[day] ??
                                  "bg-gray-100 text-gray-700 border border-gray-200",
                              )}
                            >
                              {day}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center font-mono text-xs text-gray-600 whitespace-nowrap">
                            {count} {count === 1 ? "room" : "rooms"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* User — department view with filters + live search */
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center bg-white border border-gray-200 rounded-xl overflow-hidden divide-x divide-gray-200 shadow-sm flex-1">
                <div className="flex items-center gap-2 px-4 py-2.5 text-sm text-gray-500 font-medium whitespace-nowrap">
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.8}
                      d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2a1 1 0 01-.293.707L13 13.414V19a1 1 0 01-.553.894l-4 2A1 1 0 017 21v-7.586L3.293 6.707A1 1 0 013 6V4z"
                    />
                  </svg>
                  Filter By
                </div>

                <div className="relative flex items-stretch">
                  <select
                    value={sortDayOrder}
                    onChange={(e) =>
                      setSortDayOrder(e.target.value as "asc" | "desc")
                    }
                    className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
                  >
                    <option value="asc">Day ↑</option>
                    <option value="desc">Day ↓</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                </div>

                <div className="relative flex items-stretch">
                  <select
                    value={filterDay}
                    onChange={(e) => setFilterDay(e.target.value)}
                    className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
                  >
                    <option value="">All Days</option>
                    {DAYS_ORDER.slice(0, 5).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                </div>

                <div className="relative flex items-stretch">
                  <select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                    className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
                  >
                    <option value="">All Types</option>
                    <option value="L">Lecture</option>
                    <option value="P">Lab</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                </div>

                <button
                  onClick={() => {
                    setFilterDay("");
                    setFilterType("");
                    setSortDayOrder("asc");
                    setSearchQuery("");
                  }}
                  className="flex items-center gap-1.5 px-4 py-2.5 text-sm text-red-500 hover:text-red-600 font-medium whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            </div>

            <SectionTable
              title={userDept || undefined}
              entries={activeUserEntries}
              showDept={true}
              showProgram={true}
              headerColor="bg-emerald-50"
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onViewAll={() =>
                setModal({
                  title: "Full Schedule",
                  entries: activeUserEntries,
                  showDept: true,
                  showProgram: true,
                })
              }
              onExport={() =>
                exportCSV(activeUserEntries, `${schedule.name} — My Department`)
              }
            />
          </div>
        )}
      </main>
    </div>
  );
}
