"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import toast from "react-hot-toast";
import { z } from "zod";

import { authApi } from "@/lib/api";
import {
  ACADEMIC_TITLES,
  ADMIN_DEPARTMENT,
  DEPARTMENT_NAMES,
  DEPARTMENT_PROGRAMS,
} from "@/lib/departments";

// ---------------------------------------------------------------------------
// Zod schema
// ---------------------------------------------------------------------------

const schema = z
  .object({
    email: z.string().email("Invalid email address"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Za-z]/, "Password must contain at least one letter")
      .regex(/\d/, "Password must contain at least one number"),
    confirm_password: z.string(),
    title: z.string().optional(),
    custom_title: z.string().optional(),
    first_name: z.string().min(1, "First name is required"),
    last_name: z.string().min(1, "Last name is required"),
    department: z.string().min(1, "Please select a department"),
    program: z.string().optional(),
    accept_terms: z.literal(true, {
      errorMap: () => ({ message: "You must accept the terms and conditions" }),
    }),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: "Passwords do not match",
    path: ["confirm_password"],
  })
  .refine(
    (d) =>
      d.title !== "Other" ||
      (d.custom_title && d.custom_title.trim().length > 0),
    {
      message: "Please specify your title",
      path: ["custom_title"],
    },
  )
  .refine(
    (d) => {
      // Admin doesn't need a program
      if (d.department === ADMIN_DEPARTMENT) return true;
      // Regular departments require a program selection
      return !!d.program;
    },
    {
      message: "Please select a program / major",
      path: ["program"],
    },
  );

type FormData = z.infer<typeof schema>;

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function SignUpPage() {
  const router = useRouter();

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const selectedTitle = useWatch({ control, name: "title" });
  const selectedDept = useWatch({ control, name: "department" });

  const isOtherTitle = selectedTitle === "Other";
  const isAdminRole = selectedDept === ADMIN_DEPARTMENT;
  const programs = selectedDept ? (DEPARTMENT_PROGRAMS[selectedDept] ?? []) : [];

  const onSubmit = async (data: FormData) => {
    try {
      const finalTitle =
        data.title === "Other"
          ? (data.custom_title?.trim() || undefined)
          : (data.title || undefined);

      await authApi.register({
        email: data.email.trim().toLowerCase(),
        password: data.password,
        confirm_password: data.confirm_password,
        title: finalTitle,
        first_name: data.first_name,
        last_name: data.last_name,
        department: data.department === ADMIN_DEPARTMENT ? ADMIN_DEPARTMENT : data.department,
        program: data.department === ADMIN_DEPARTMENT ? undefined : data.program,
        role: data.department === ADMIN_DEPARTMENT ? "ADMIN" : "USER",
      });
      toast.success("Account created! Please sign in.");
      router.push("/login");
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Registration failed");
    }
  };

  return (
    <div className="card w-full max-w-lg p-10 my-8">
      <h1 className="text-3xl font-bold text-center text-gray-900 mb-8">
        Create an Account
      </h1>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        {/* Email */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Email address
          </label>
          <input
            {...register("email")}
            type="email"
            placeholder="you@kmitl.ac.th"
            className="input-field"
            autoComplete="email"
          />
          {errors.email && (
            <p className="mt-1 text-xs text-red-500">{errors.email.message}</p>
          )}
        </div>

        {/* Password */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Password
          </label>
          <input
            {...register("password")}
            type="password"
            placeholder="••••••••"
            className="input-field"
            autoComplete="new-password"
          />
          {errors.password && (
            <p className="mt-1 text-xs text-red-500">{errors.password.message}</p>
          )}
        </div>

        {/* Confirm Password */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Confirm Password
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

        {/* Title / Prefix */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">Title</label>
          <select {...register("title")} className="input-field">
            <option value="">— Select title —</option>
            {ACADEMIC_TITLES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            <option value="Other">Other</option>
          </select>

          {isOtherTitle && (
            <div className="mt-2">
              <input
                {...register("custom_title")}
                type="text"
                placeholder="Please specify your title (e.g. Col. Dr.)"
                className="input-field"
              />
              {errors.custom_title && (
                <p className="mt-1 text-xs text-red-500">{errors.custom_title.message}</p>
              )}
            </div>
          )}
        </div>

        {/* Name Row */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              First Name
            </label>
            <input
              {...register("first_name")}
              placeholder="Somchai"
              className="input-field"
            />
            {errors.first_name && (
              <p className="mt-1 text-xs text-red-500">{errors.first_name.message}</p>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              Last Name
            </label>
            <input
              {...register("last_name")}
              placeholder="Jaidee"
              className="input-field"
            />
            {errors.last_name && (
              <p className="mt-1 text-xs text-red-500">{errors.last_name.message}</p>
            )}
          </div>
        </div>

        {/* Department */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Department
          </label>
          <select
            {...register("department", {
              onChange: () => {
                // Reset program when department changes
                setValue("program", "");
              },
            })}
            className="input-field"
          >
            <option value="">— Select department —</option>
            {DEPARTMENT_NAMES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            <option value={ADMIN_DEPARTMENT}>{ADMIN_DEPARTMENT}</option>
          </select>

          {/* Role badge hint */}
          {selectedDept && (
            <p className="mt-1.5 text-xs flex items-center gap-1.5">
              Role will be assigned as{" "}
              <span
                className={
                  isAdminRole
                    ? "font-semibold text-accent-500 bg-accent-400/10 px-2 py-0.5 rounded-md"
                    : "font-semibold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-md"
                }
              >
                {isAdminRole ? "Admin" : "User"}
              </span>
            </p>
          )}
          {errors.department && (
            <p className="mt-1 text-xs text-red-500">{errors.department.message}</p>
          )}
        </div>

        {/* Program / Major — cascading from department */}
        {selectedDept && !isAdminRole && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              Program / Major
            </label>
            <select {...register("program")} className="input-field">
              <option value="">— Select program —</option>
              {programs.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            {errors.program && (
              <p className="mt-1 text-xs text-red-500">{errors.program.message}</p>
            )}
          </div>
        )}

        {/* Terms */}
        <div className="flex items-start gap-3">
          <input
            {...register("accept_terms")}
            type="checkbox"
            id="accept_terms"
            className="mt-0.5 h-4 w-4 accent-accent-400 rounded"
          />
          <label htmlFor="accept_terms" className="text-sm text-gray-600">
            I accept terms and conditions
          </label>
        </div>
        {errors.accept_terms && (
          <p className="-mt-3 text-xs text-red-500">{errors.accept_terms.message}</p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="btn-primary w-full mt-2"
        >
          {isSubmitting ? "Creating account…" : "Sign Up"}
        </button>
      </form>

      <p className="text-center text-sm text-gray-500 mt-6">
        Already have an account?{" "}
        <Link
          href="/login"
          className="text-accent-400 font-semibold hover:underline"
        >
          Sign In
        </Link>
      </p>
    </div>
  );
}
