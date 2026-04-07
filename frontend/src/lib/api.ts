import axios from "axios";

import { useAuthStore } from "@/store/auth";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true, // send httpOnly refresh-token cookie automatically
});

// Attach the access token to every request
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (token: string) => void;
  reject: (err: unknown) => void;
}> = [];

function processQueue(error: unknown, token: string | null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(token as string);
  });
  failedQueue = [];
}

// On 401, try to refresh the token once, then replay the original request
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;

    if (error.response?.status !== 401 || original._retry) {
      return Promise.reject(error);
    }

    // Don't try to refresh on the auth endpoints themselves — a 401 from
    // /auth/login means wrong credentials, not an expired session.
    const url: string = original?.url || "";
    if (url.includes("/auth/login") || url.includes("/auth/refresh")) {
      return Promise.reject(error);
    }

    if (isRefreshing) {
      return new Promise<string>((resolve, reject) => {
        failedQueue.push({ resolve, reject });
      })
        .then((token) => {
          original.headers.Authorization = `Bearer ${token}`;
          return api(original);
        })
        .catch(Promise.reject);
    }

    original._retry = true;
    isRefreshing = true;

    try {
      const { data } = await axios.post(
        `${API_URL}/auth/refresh`,
        {},
        { withCredentials: true }
      );
      const newToken: string = data.access_token;
      useAuthStore.getState().setAccessToken(newToken);
      api.defaults.headers.common.Authorization = `Bearer ${newToken}`;
      processQueue(null, newToken);
      original.headers.Authorization = `Bearer ${newToken}`;
      return api(original);
    } catch (refreshError) {
      processQueue(refreshError, null);
      useAuthStore.getState().logout();
      if (typeof window !== "undefined") {
        window.location.href = "/login";
      }
      return Promise.reject(refreshError);
    } finally {
      isRefreshing = false;
    }
  }
);

// ─── Auth ────────────────────────────────────────────────────────────────────

export const authApi = {
  register: (data: {
    email: string;
    password: string;
    confirm_password: string;
    title?: string;
    first_name: string;
    last_name: string;
    department?: string;
    program?: string;
    role?: string;
  }) => api.post("/auth/register", data),

  login: (data: { email: string; password: string }) =>
    api.post<{ access_token: string; token_type: string; user: import("@/types").User }>(
      "/auth/login",
      data
    ),

  logout: () => api.post("/auth/logout"),

  refresh: () =>
    api.post<{ access_token: string }>("/auth/refresh"),

  forgotPassword: (email: string) =>
    api.post("/auth/forgot-password", { email }),

  resetPassword: (data: {
    token: string;
    new_password: string;
    confirm_password: string;
  }) => api.post("/auth/reset-password", data),

  changePassword: (data: { current_password: string; new_password: string; confirm_password: string }) =>
    api.post("/auth/change-password", data),
};

// ─── Users ───────────────────────────────────────────────────────────────────

export const usersApi = {
  getMe: () => api.get<import("@/types").User>("/users/me"),

  updateMe: (data: {
    first_name?: string;
    last_name?: string;
    department?: string;
  }) => api.patch<import("@/types").User>("/users/me", data),

  uploadAvatar: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<import("@/types").User>("/users/me/avatar", form);
  },

  // Admin
  listAll: () => api.get<import("@/types").User[]>("/users/"),
  updateRole: (userId: string, role: "ADMIN" | "USER") =>
    api.patch<import("@/types").User>(`/users/${userId}/role`, { role }),
  deleteUser: (userId: string) => api.delete(`/users/${userId}`),
};

// ─── Rooms ────────────────────────────────────────────────────────────────────

export const roomsApi = {
  list: () => api.get<import("@/types").Room[]>("/rooms/"),

  create: (data: Omit<import("@/types").Room, "id">) =>
    api.post<import("@/types").Room>("/rooms/", data),

  update: (id: string, data: Partial<Omit<import("@/types").Room, "id">>) =>
    api.patch<import("@/types").Room>(`/rooms/${id}`, data),

  delete: (id: string) => api.delete(`/rooms/${id}`),

  uploadCsv: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<{ message: string; count: number }>("/rooms/upload", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },
};

// ─── Schedules ───────────────────────────────────────────────────────────────

export const schedulesApi = {
  list: () => api.get<import("@/types").Schedule[]>("/schedules/"),

  get: (id: string) => api.get<import("@/types").ScheduleDetail>(`/schedules/${id}`),

  preview: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<{ file_token: string; activities: import("@/types").CourseActivity[] }>(
      "/schedules/preview",
      form,
      { headers: { "Content-Type": "multipart/form-data" } }
    );
  },

  create: (data: {
    name: string;
    objective?: string;
    file?: File;
    file_token?: string;
    locked_rooms?: Record<string, string>;
    time_only_activity_ids?: string[];
    standing_activity_ids?: string[];
  }) => {
    const form = new FormData();
    form.append("name", data.name);
    if (data.objective) form.append("objective", data.objective);
    if (data.file) form.append("file", data.file);
    if (data.file_token) form.append("file_token", data.file_token);
    if (data.locked_rooms) form.append("locked_rooms", JSON.stringify(data.locked_rooms));
    if (data.time_only_activity_ids?.length)
      form.append("time_only_activity_ids", JSON.stringify(data.time_only_activity_ids));
    if (data.standing_activity_ids?.length)
      form.append("standing_activity_ids", JSON.stringify(data.standing_activity_ids));
    return api.post<{ message: string; schedule_id: string }>("/schedules/", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  autoMap: (fileToken: string) => {
    const form = new FormData();
    form.append("file_token", fileToken);
    return api.post<{
      time_only_ids: string[];
      standing_ids: string[];
      locked_rooms: Record<string, string>;
      summary: { time_only_matched: number; standing_matched: number; locked_rooms_matched: number };
    }>("/schedules/auto-map", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  publish: (id: string) => api.patch<import("@/types").Schedule>(`/schedules/${id}/publish`),

  delete: (id: string) => api.delete(`/schedules/${id}`),
};
