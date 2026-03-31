"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { CourseActivity } from "@/types";

interface TimetableDraftState {
  name: string;
  objective: string;
  fileName: string;
  fileToken: string;
  activities: CourseActivity[];
  lockedRooms: Record<string, string>;
  timeOnlyIds: string[];
  standingIds: string[];

  setName: (name: string) => void;
  setObjective: (objective: string) => void;
  setPreview: (fileName: string, fileToken: string, activities: CourseActivity[]) => void;
  setLockedRooms: (lockedRooms: Record<string, string>) => void;
  setTimeOnlyIds: (ids: string[]) => void;
  setStandingIds: (ids: string[]) => void;
  clearDraft: () => void;
}

export const useTimetableDraftStore = create<TimetableDraftState>()(
  persist(
    (set) => ({
      name: "",
      objective: "",
      fileName: "",
      fileToken: "",
      activities: [],
      lockedRooms: {},
      timeOnlyIds: [],
      standingIds: [],

      setName: (name) => set({ name }),
      setObjective: (objective) => set({ objective }),
      setPreview: (fileName, fileToken, activities) =>
        set({ fileName, fileToken, activities, lockedRooms: {}, timeOnlyIds: [], standingIds: [] }),
      setLockedRooms: (lockedRooms) => set({ lockedRooms }),
      setTimeOnlyIds: (timeOnlyIds) => set({ timeOnlyIds }),
      setStandingIds: (standingIds) => set({ standingIds }),
      clearDraft: () =>
        set({
          name: "",
          objective: "",
          fileName: "",
          fileToken: "",
          activities: [],
          lockedRooms: {},
          timeOnlyIds: [],
          standingIds: [],
        }),
    }),
    {
      name: "timetable-draft",
    },
  ),
);
