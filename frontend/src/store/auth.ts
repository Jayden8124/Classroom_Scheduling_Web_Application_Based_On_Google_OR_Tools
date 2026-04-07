"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { User } from "@/types";

interface AuthState {
  user: User | null;
  accessToken: string | null;
  isLoading: boolean;
  setUser: (user: User | null) => void;
  setAccessToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      isLoading: true,
      setUser: (user) => set({ user }),
      setAccessToken: (accessToken) => set({ accessToken }),
      setLoading: (isLoading) => set({ isLoading }),
      logout: () => set({ user: null, accessToken: null }),
    }),
    {
      name: "auth-storage",
      partialize: (state) => ({
        // Strip avatar_url before persisting — base64 data URLs can exceed
        // localStorage quota (~5 MB). Avatar is re-fetched from /users/me on
        // app init via initAuth.
        user: state.user
          ? { ...state.user, avatar_url: null }
          : null,
        accessToken: state.accessToken,
      }),
    }
  )
);
