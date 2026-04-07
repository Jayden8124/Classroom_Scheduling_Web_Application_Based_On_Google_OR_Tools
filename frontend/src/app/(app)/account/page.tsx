"use client";

import { Camera } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";

import ChangePasswordModal from "@/components/change-password-modal";
import Navbar from "@/components/navbar";
import { usersApi } from "@/lib/api";
import { getAvatarUrl, getInitials } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";

interface FormData {
  first_name: string;
  last_name: string;
}

export default function AccountPage() {
  const { user, setUser } = useAuthStore();
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [avatarLoading, setAvatarLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting, isDirty },
  } = useForm<FormData>({
    defaultValues: {
      first_name: user?.first_name ?? "",
      last_name: user?.last_name ?? "",
    },
  });

  useEffect(() => {
    if (!user) return;

    reset({
      first_name: user.first_name,
      last_name: user.last_name,
    });
  }, [user, reset]);

  const onSubmit = async (data: FormData) => {
    try {
      const res = await usersApi.updateMe(data);
      setUser(res.data);
      toast.success("Profile updated!");
    } catch {
      toast.error("Failed to update profile");
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarLoading(true);
    try {
      const res = await usersApi.uploadAvatar(file);
      setUser(res.data);
      toast.success("Avatar updated!");
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to upload avatar");
    } finally {
      setAvatarLoading(false);
      e.target.value = "";
    }
  };

  const avatarUrl = getAvatarUrl(user?.avatar_url ?? null);
  const initials = user ? getInitials(user.first_name, user.last_name) : "?";
  const fullName = user
    ? [user.title, user.first_name, user.last_name].filter(Boolean).join(" ")
    : "";
  const titleText = user?.title?.trim() ?? "";
  const titleFieldWidth = titleText
    ? `calc(${Math.min(Math.max(titleText.length + 1, 6), 18)}ch + 2.25rem)`
    : "7rem";

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar />

      <main className="flex-1 p-8 flex items-start justify-center">
        <div className="card w-full max-w-4xl p-10">
          {/* Avatar */}
          <div className="flex flex-col items-center mb-8">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={avatarLoading}
              className="relative group"
            >
              <div className="relative w-20 h-20 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
                {avatarUrl ? (
                  <Image
                    src={avatarUrl}
                    alt="avatar"
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                ) : (
                  <span className="text-2xl font-bold text-gray-500">{initials}</span>
                )}
              </div>
              <div className="absolute inset-0 rounded-full bg-black/20 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Camera className="w-6 h-6 text-white" />
              </div>
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="mt-2 text-sm text-accent-400 hover:underline"
            >
              {avatarLoading ? "Uploading…" : "Upload Photo"}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarChange}
            />
          </div>

          {/* Profile Form */}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            <div className="text-center -mt-2">
              <p className="text-sm font-medium text-gray-700">{fullName || "Your profile"}</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Your email
              </label>
              <div className="input-field opacity-60 cursor-default break-all whitespace-normal min-h-[52px]">
                {user?.email ?? ""}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 md:[grid-template-columns:auto_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="md:w-fit">
                <label className="block text-sm font-medium text-gray-700 mb-1.5">Title</label>
                <input
                  value={user?.title ?? ""}
                  placeholder="Not set"
                  readOnly
                  style={{ width: titleFieldWidth }}
                  className="input-field w-full md:w-auto min-w-[7rem] max-w-full md:max-w-[18rem] opacity-60 cursor-not-allowed"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  First Name
                </label>
                <input {...register("first_name")} className="input-field" />
              </div>
              <div className="min-w-0">
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Last Name
                </label>
                <input {...register("last_name")} className="input-field" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Department
                </label>
                <input
                  value={user?.department ?? ""}
                  placeholder="Not set"
                  readOnly
                  className="input-field opacity-60 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Program / Major
                </label>
                <input
                  value={user?.program ?? ""}
                  placeholder={user?.role === "ADMIN" ? "Not applicable for admin accounts" : "Not set"}
                  readOnly
                  className="input-field opacity-60 cursor-not-allowed"
                />
              </div>
            </div>

            {/* Password section */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Password</label>
              <div className="flex items-center gap-3">
                <input
                  type="password"
                  value="••••••••"
                  readOnly
                  className="input-field opacity-60 cursor-not-allowed"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(true)}
                  className="btn-primary !py-3 !px-6 flex-shrink-0"
                >
                  Edit
                </button>
              </div>
            </div>

            <div className="flex justify-center pt-4">
              <button
                type="submit"
                disabled={isSubmitting || !isDirty}
                className="btn-success px-12"
              >
                {isSubmitting ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      </main>

      {showPasswordModal && (
        <ChangePasswordModal onClose={() => setShowPasswordModal(false)} />
      )}
    </div>
  );
}
