"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { z } from "zod";

import { authApi } from "@/lib/api";

const schema = z
  .object({
    new_password: z.string().min(8, "Password must be at least 8 characters"),
    confirm_password: z.string(),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: "Passwords do not match",
    path: ["confirm_password"],
  });

type FormData = z.infer<typeof schema>;

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async (data: FormData) => {
    if (!token) {
      toast.error("Invalid reset link");
      return;
    }
    try {
      await authApi.resetPassword({ token, ...data });
      toast.success("Password reset successfully!");
      router.push("/login");
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Reset failed. The link may have expired.");
    }
  };

  return (
    <div className="card w-full max-w-md p-10">
      <h1 className="text-3xl font-bold text-center text-gray-900 mb-8">
        New Password
      </h1>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            New Password
          </label>
          <input
            {...register("new_password")}
            type="password"
            placeholder="••••••••"
            className="input-field"
            autoComplete="new-password"
          />
          {errors.new_password && (
            <p className="mt-1 text-xs text-red-500">{errors.new_password.message}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Confirm New Password
          </label>
          <input
            {...register("confirm_password")}
            type="password"
            placeholder="••••••••"
            className="input-field"
            autoComplete="new-password"
          />
          {errors.confirm_password && (
            <p className="mt-1 text-xs text-red-500">{errors.confirm_password.message}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !token}
          className="btn-primary w-full mt-2"
        >
          {isSubmitting ? "Resetting…" : "Reset Password"}
        </button>
      </form>

      <p className="text-center text-sm text-gray-500 mt-6">
        <Link href="/login" className="text-accent-400 hover:underline">
          Back to Sign In
        </Link>
      </p>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="card w-full max-w-md p-10 text-center">Loading…</div>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
