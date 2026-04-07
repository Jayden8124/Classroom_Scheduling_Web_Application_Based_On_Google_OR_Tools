"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { z } from "zod";

import { authApi } from "@/lib/api";

const schema = z.object({
  email: z.string().email("Invalid email address"),
});

type FormData = z.infer<typeof schema>;

export default function ForgotPasswordPage() {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async (data: FormData) => {
    try {
      const res = await authApi.forgotPassword(data.email.trim().toLowerCase());
      toast.success(res.data.message || "Reset link sent!");
    } catch {
      toast.error("Something went wrong. Please try again.");
    }
  };

  return (
    <div className="card w-full max-w-md p-10">
      <h1 className="text-3xl font-bold text-center text-gray-900 mb-8">
        Reset Password
      </h1>

      {isSubmitSuccessful ? (
        <div className="text-center space-y-4">
          <p className="text-gray-600">
            If an account exists for that email, a password reset link has been sent.
          </p>
          <p className="text-sm text-gray-400">
            Check the server console / API response for the dev reset token.
          </p>
          <Link href="/login" className="block text-accent-400 font-semibold hover:underline">
            Back to Sign In
          </Link>
        </div>
      ) : (
        <>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Email address
              </label>
              <input
                {...register("email")}
                type="email"
                placeholder="admin@test.com"
                className="input-field"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-500">{errors.email.message}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="btn-primary w-full mt-2"
            >
              {isSubmitting ? "Sending…" : "Send"}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-6">
            <Link href="/login" className="text-accent-400 hover:underline">
              Back to Sign In
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
