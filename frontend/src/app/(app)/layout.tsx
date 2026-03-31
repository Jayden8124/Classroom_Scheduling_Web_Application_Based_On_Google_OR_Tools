"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { usersApi } from "@/lib/api";
import { useAuthStore } from "@/store/auth";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { setUser, setLoading, isLoading } = useAuthStore();

  useEffect(() => {
    async function initAuth() {
      // Read from getState() to avoid stale closure over pre-hydration null value
      const token = useAuthStore.getState().accessToken;
      if (token) {
        try {
          const res = await usersApi.getMe();
          setUser(res.data);
        } catch {
          // Token invalid — axios interceptor tries refresh automatically.
          // If refresh also fails, interceptor calls logout() + redirects to /login.
        }
      } else {
        router.replace("/login");
      }
      setLoading(false);
    }
    initAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-gray-400 text-sm">Loading…</div>
      </div>
    );
  }

  return <>{children}</>;
}
