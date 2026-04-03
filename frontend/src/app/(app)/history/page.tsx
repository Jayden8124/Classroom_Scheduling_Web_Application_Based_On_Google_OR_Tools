"use client";

import { ChevronDown, RotateCcw, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import Navbar from "@/components/navbar";
import { schedulesApi } from "@/lib/api";
import { cn, formatDate } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import type { Schedule, ScheduleResult, ScheduleStatus } from "@/types";

type SortOrder = "asc" | "desc";

export default function HistoryPage() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === "ADMIN";

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortDate, setSortDate] = useState<SortOrder>("desc");
  const [filterStatus, setFilterStatus] = useState<ScheduleStatus | "">("");
  const [filterResult, setFilterResult] = useState<ScheduleResult | "">("");
  const [filterName, setFilterName] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval>>(null);

  const fetchSchedules = useCallback(async () => {
    try {
      const res = await schedulesApi.list();
      setSchedules(res.data);
    } catch {
      toast.error("Failed to load schedules");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSchedules();
  }, [fetchSchedules]);

  // Auto-poll every 5s while any schedule is PROCESSING
  const hasProcessing = schedules.some((s) => s.status === "PROCESSING");
  useEffect(() => {
    if (hasProcessing) {
      pollRef.current = setInterval(fetchSchedules, 5000);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [hasProcessing, fetchSchedules]);

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this schedule permanently?")) return;
    setDeleting(id);
    try {
      await schedulesApi.delete(id);
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      toast.success("Schedule deleted");
    } catch {
      toast.error("Failed to delete schedule");
    } finally {
      setDeleting(null);
    }
  };

  const resetFilters = () => {
    setSortDate("desc");
    setFilterStatus("");
    setFilterResult("");
    setFilterName("");
  };

  // Build a stable sequential ID map based on creation order (oldest = 1)
  const seqIdMap = new Map<string, number>();
  [...schedules]
    .sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    )
    .forEach((s, i) => seqIdMap.set(s.id, i + 1));

  const filtered = schedules
    .filter((s) =>
      filterName
        ? s.name.toLowerCase().includes(filterName.toLowerCase())
        : true,
    )
    .filter((s) => (filterStatus ? s.status === filterStatus : true))
    .filter((s) => (filterResult ? s.result === filterResult : true))
    .sort((a, b) => {
      const diff =
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      return sortDate === "asc" ? diff : -diff;
    });

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar active="history" />

      <main className="flex-1 p-8 max-w-[120rem] mx-auto w-full">
        <h1 className="text-3xl font-bold text-gray-900 text-center mb-8">
          {isAdmin ? "History Schedules" : "Timetable Results"}
        </h1>

        {/* Filters Bar */}
        <div className="flex items-center gap-4 mb-5">
          {/* Connected filter card */}
          <div className="flex items-center bg-white border border-gray-200 rounded-xl overflow-hidden divide-x divide-gray-200 shadow-sm flex-1">
            {/* Filter By label */}
            <div className="flex items-center gap-2 px-4 py-2.5 text-sm text-gray-500 font-medium whitespace-nowrap">
              {/* filter icon */}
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

            {/* Search by name */}
            <div className="flex items-center gap-2 px-4 py-2 flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-gray-400 shrink-0" />
              <input
                type="text"
                value={filterName}
                onChange={(e) => setFilterName(e.target.value)}
                placeholder="Search by name…"
                className="text-sm text-gray-700 bg-transparent focus:outline-none w-full placeholder:text-gray-400"
              />
            </div>

            {/* Order Date */}
            <div className="relative flex items-center">
              <select
                value={sortDate}
                onChange={(e) => setSortDate(e.target.value as SortOrder)}
                className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
              >
                <option value="desc">Order Date ↓</option>
                <option value="asc">Order Date ↑</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 w-3.5 h-3.5 text-gray-400" />
            </div>

            {/* Order Status (admin only) */}
            {isAdmin && (
              <div className="relative flex items-center">
                <select
                  value={filterStatus}
                  onChange={(e) =>
                    setFilterStatus(e.target.value as ScheduleStatus | "")
                  }
                  className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
                >
                  <option value="">Order Status</option>
                  <option value="PROCESSING">Processing</option>
                  <option value="COMPLETE">Complete</option>
                  <option value="FAILED">Failed</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 w-3.5 h-3.5 text-gray-400" />
              </div>
            )}

            {/* Order Result (admin only) */}
            {isAdmin && (
              <div className="relative flex items-center">
                <select
                  value={filterResult}
                  onChange={(e) =>
                    setFilterResult(e.target.value as ScheduleResult | "")
                  }
                  className="appearance-none pl-4 pr-8 py-2.5 text-sm text-gray-700 bg-white focus:outline-none cursor-pointer"
                >
                  <option value="">Order Result</option>
                  <option value="FEASIBLE">Feasible</option>
                  <option value="INFEASIBLE">Infeasible</option>
                  <option value="UNKNOWN">Unknown</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 w-3.5 h-3.5 text-gray-400" />
              </div>
            )}

            {/* Reset */}
            <button
              onClick={resetFilters}
              className="flex items-center gap-1.5 px-4 py-2.5 text-sm text-red-500 hover:text-red-600 font-medium whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filter
            </button>
          </div>

          {/* Edit button (admin only) */}
          {isAdmin && (
            <button
              onClick={() => setEditMode((v) => !v)}
              className={cn(
                "btn-primary !py-2.5 !px-8 whitespace-nowrap",
                editMode && "bg-gray-500 hover:bg-gray-600",
              )}
            >
              {editMode ? "Done" : "Edit"}
            </button>
          )}
        </div>

        {/* Table — #3 card hover lift */}
        <div className="card hover:shadow-md">
          <div className="overflow-x-auto rounded-2xl">
            {loading ? (
              /* #6 skeleton loading */
              <table className="w-full min-w-[96rem] text-sm whitespace-nowrap">
                <tbody>
                  {[...Array(6)].map((_, i) => (
                    <tr key={i} className="border-b border-gray-50">
                      <td className="px-5 py-4 w-24">
                        <div className="h-7 w-14 bg-gray-100 rounded-lg animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-4 w-6 bg-gray-100 rounded animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-4 w-48 bg-gray-100 rounded animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-4 w-28 bg-gray-100 rounded animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-4 w-20 bg-gray-100 rounded animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-5 w-16 bg-gray-100 rounded-lg animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-5 w-16 bg-gray-100 rounded-lg animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-4 w-12 bg-gray-100 rounded animate-pulse" />
                      </td>
                      <td className="px-5 py-4">
                        <div className="h-5 w-16 bg-gray-100 rounded-lg animate-pulse" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-gray-400 text-sm">
                No schedules found.
              </div>
            ) : (
              <table className="w-full min-w-[96rem] text-sm text-center whitespace-nowrap">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                      ID
                    </th>
                    <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                      Name
                    </th>
                    <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                      CREATED DATE
                    </th>
                    {isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        STATUS
                      </th>
                    )}
                    {!isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        CREATED BY
                      </th>
                    )}
                    {isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        SOLVER
                      </th>
                    )}
                    {isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        GAP
                      </th>
                    )}
                    {isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        DURATION
                      </th>
                    )}
                    {isAdmin && (
                      <th className="text-center px-5 py-3.5 font-semibold text-gray-700">
                        PUBLISHED
                      </th>
                    )}
                    <th className="text-center px-5 py-3.5 font-semibold text-gray-700 w-24"></th>
                    {editMode && <th className="px-5 py-3.5 w-12"></th>}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s, idx) => {
                    const canView =
                      (s.status === "COMPLETE" || s.status === "PROCESSING") &&
                      (isAdmin || s.published);

                    return (
                      <tr
                        key={s.id}
                        className="border-b border-gray-50 hover:bg-gray-50 animate-fade-in"
                        style={{
                          animationDelay: `${Math.min(idx * 30, 450)}ms`,
                        }}
                      >
                        {/* ID (sequential by creation order) */}
                        <td className="px-5 py-4 text-gray-600 text-center font-mono tabular-nums">
                          {seqIdMap.get(s.id) ?? idx + 1}
                        </td>

                        {/* Name */}
                        <td className="px-5 py-4 font-medium text-gray-800">
                          {s.name}
                        </td>

                        {/* Created Date */}
                        <td className="px-5 py-4 text-gray-500">
                          {formatDate(s.created_at)}
                        </td>

                        {/* Status — #8 PROCESSING pulse dot */}
                        {isAdmin && (
                          <td className="px-5 py-4 text-gray-600 text-center">
                            {s.status === "PROCESSING" ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="relative flex h-2 w-2">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-orange-500" />
                                </span>
                                Processing
                              </span>
                            ) : (
                              s.status.charAt(0) +
                              s.status.slice(1).toLowerCase()
                            )}
                          </td>
                        )}

                        {/* Created By (non-admin) */}
                        {!isAdmin && (
                          <td className="px-5 py-4 text-gray-600">
                            {s.created_by_name}
                          </td>
                        )}

                        {/* Result — shows solver status (OPTIMAL/FEASIBLE/INFEASIBLE etc.) */}
                        {isAdmin && (
                          <td className="px-5 py-4">
                            {s.solver_status ? (
                              <span
                                className={cn(
                                  "text-xs font-bold px-3 py-1 rounded-lg whitespace-nowrap",
                                  s.solver_status === "OPTIMAL" &&
                                    "text-emerald-700 bg-emerald-100 border border-emerald-200",
                                  s.solver_status === "FEASIBLE" &&
                                    "text-purple-700 bg-purple-100 border border-purple-200",
                                  s.solver_status === "INFEASIBLE" &&
                                    "text-red-600 bg-red-100 border border-red-200",
                                  s.solver_status === "MODEL_INVALID" &&
                                    "text-amber-600 bg-amber-100 border border-amber-200",
                                  s.solver_status === "ERROR" &&
                                    "text-red-600 bg-red-100 border border-red-200",
                                  s.solver_status === "UNKNOWN" &&
                                    "text-gray-500 bg-gray-100 border border-gray-200",
                                )}
                                title={s.error_message || undefined}
                              >
                                {s.solver_status}
                              </span>
                            ) : (
                              <span className="text-xs text-gray-300">—</span>
                            )}
                          </td>
                        )}

                        {/* Solver — shows gap percentage */}
                        {isAdmin && (
                          <td className="px-5 py-4">
                            {s.gap_percentage != null ? (
                              <span
                                className={cn(
                                  "text-xs font-bold px-3 py-1 rounded-lg whitespace-nowrap",
                                  s.gap_percentage === 0 &&
                                    "text-emerald-700 bg-emerald-100 border border-emerald-200",
                                  s.gap_percentage > 0 &&
                                    s.gap_percentage <= 5 &&
                                    "text-blue-700 bg-blue-100 border border-blue-200",
                                  s.gap_percentage > 5 &&
                                    s.gap_percentage <= 30 &&
                                    "text-amber-700 bg-amber-100 border border-amber-200",
                                  s.gap_percentage > 30 &&
                                    "text-red-600 bg-red-100 border border-red-200",
                                )}
                              >
                                {s.gap_percentage}%
                              </span>
                            ) : (
                              <span className="text-xs text-gray-300">—</span>
                            )}
                          </td>
                        )}

                        {/* Duration */}
                        {isAdmin && (
                          <td className="px-5 py-4 text-xs font-mono text-gray-500 tabular-nums">
                            {s.solve_time_seconds != null
                              ? s.solve_time_seconds < 60
                                ? `${s.solve_time_seconds.toFixed(1)}s`
                                : (() => {
                                    const totalSec = Math.round(
                                      s.solve_time_seconds,
                                    );
                                    const m = Math.floor(totalSec / 60);
                                    const sec = totalSec % 60;
                                    return sec === 0
                                      ? `${m}m`
                                      : `${m}m ${sec}s`;
                                  })()
                              : s.status === "PROCESSING"
                                ? "…"
                                : "—"}
                          </td>
                        )}

                        {/* Published badge */}
                        {isAdmin && (
                          <td className="px-5 py-4">
                            {s.published ? (
                              <span className="text-xs font-bold px-3 py-1 rounded-lg text-green-700 bg-green-100 border border-green-200 whitespace-nowrap">
                                Published
                              </span>
                            ) : (
                              <span className="text-xs font-bold px-3 py-1 rounded-lg text-gray-500 bg-gray-100 border border-gray-200 whitespace-nowrap">
                                Draft
                              </span>
                            )}
                          </td>
                        )}

                        {/* View button */}
                        <td className="px-5 py-4 text-center">
                          {canView ? (
                            <Link
                              href={`/history/${s.id}`}
                              className="inline-flex items-center justify-center bg-accent-400 hover:bg-accent-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition-colors whitespace-nowrap"
                            >
                              View
                            </Link>
                          ) : (
                            <span className="inline-flex items-center justify-center bg-gray-200 text-gray-400 text-xs font-semibold px-4 py-2 rounded-lg cursor-not-allowed whitespace-nowrap">
                              View
                            </span>
                          )}
                        </td>

                        {/* Delete (edit mode only) */}
                        {editMode && (
                          <td className="px-5 py-4">
                            <button
                              onClick={() => handleDelete(s.id)}
                              disabled={deleting === s.id}
                              className="text-red-400 hover:text-red-600 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
