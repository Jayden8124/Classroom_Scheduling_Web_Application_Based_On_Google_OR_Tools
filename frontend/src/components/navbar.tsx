"use client";

import { ChevronDown, LogOut, Settings } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import toast from "react-hot-toast";

import { authApi } from "@/lib/api";
import { cn, getAvatarUrl, getInitials } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";

interface NavbarProps {
  active?: "home" | "rooms" | "timetable" | "history";
}

export default function Navbar({ active }: NavbarProps) {
  const router = useRouter();
  const { user, logout } = useAuthStore();
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const isAdmin = user?.role === "ADMIN";

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // continue logout even if API call fails
    }
    logout();
    toast.success("Logged out");
    router.push("/login");
  };

  const avatarUrl = getAvatarUrl(user?.avatar_url ?? null);
  const initials = user ? getInitials(user.first_name, user.last_name) : "?";

  const navLinkClass = (page: string) =>
    cn(
      "px-5 py-2 rounded-full text-sm font-bold tracking-widest uppercase transition-all duration-200",
      active === page
        ? "bg-white text-primary-600 shadow-sm"
        : "text-white/90 hover:bg-white/30 hover:text-white hover:shadow-md hover:scale-110",
    );

  return (
    <nav className="bg-gradient-to-r from-primary-600 to-primary-500 sticky top-0 z-50 shadow-md">
      <div className="w-full px-8 h-16 flex items-center">
        {/* Left spacer — mirrors right user section width */}
        <div className="flex-1" />

        {/* Center: Nav links */}
        <div className="flex items-center gap-2">
          <Link href="/home" className={navLinkClass("home")}>
            Home
          </Link>

          {isAdmin && (
            <Link href="/rooms" className={navLinkClass("rooms")}>
              Rooms
            </Link>
          )}

          {isAdmin && (
            <Link href="/timetable" className={navLinkClass("timetable")}>
              Timetable
            </Link>
          )}

          <Link href="/history" className={navLinkClass("history")}>
            History
          </Link>
        </div>

        {/* Right: User dropdown — pushed to far right */}
        <div className="flex-1 flex justify-end">
          <div className="relative" ref={dropdownRef}>
            <button
              onClick={() => setOpen((v) => !v)}
              className={cn(
                "flex items-center gap-2.5 px-3 py-1.5 rounded-full transition-all duration-200",
                "hover:bg-white/15 focus:outline-none",
                open && "bg-white/15",
              )}
            >
              {/* Avatar */}
              <div className="relative h-8 w-8 rounded-full overflow-hidden bg-white ring-2 ring-white/40 flex items-center justify-center text-primary-600 font-extrabold text-sm flex-shrink-0 shadow-sm">
                {avatarUrl ? (
                  <Image
                    src={avatarUrl}
                    alt="avatar"
                    fill
                    sizes="32px"
                    className="object-cover"
                  />
                ) : (
                  <span>{initials}</span>
                )}
              </div>
              <div className="text-left hidden sm:block">
                <p className="text-white font-bold text-sm leading-tight tracking-wide">
                  {user ? `${user.first_name} ${user.last_name}` : ""}
                </p>
                <p className="text-orange-200 text-xs capitalize leading-tight font-medium tracking-wider">
                  {user?.role?.toLowerCase()}
                </p>
              </div>
              <ChevronDown
                className={cn(
                  "text-white/70 w-4 h-4 transition-transform duration-200 ml-0.5",
                  open && "rotate-180",
                )}
              />
            </button>

            {/* Dropdown */}
            {open && (
              <div
                className="absolute right-0 top-full mt-2.5 w-56 bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden"
                onMouseLeave={() => setOpen(false)}
              >
                {/* User info header */}
                <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-100">
                  <p className="text-sm font-bold text-gray-800 tracking-wide truncate">
                    {user ? `${user.first_name} ${user.last_name}` : ""}
                  </p>
                  <p className="text-xs text-gray-400 truncate font-medium">
                    {user?.email}
                  </p>
                </div>

                <div className="py-1">
                  <Link
                    href="/account"
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-primary-50 hover:text-primary-600 transition-colors group"
                  >
                    <span className="w-7 h-7 rounded-lg bg-accent-50 flex items-center justify-center group-hover:bg-accent-100 transition-colors">
                      <Settings className="w-3.5 h-3.5 text-accent-500" />
                    </span>
                    <span className="text-sm font-semibold tracking-wide">
                      Manage Account
                    </span>
                  </Link>

                  <div className="mx-4 h-px bg-gray-100" />

                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center gap-3 px-5 py-3 text-gray-700 hover:bg-red-50 hover:text-red-600 transition-colors group"
                  >
                    <span className="w-7 h-7 rounded-lg bg-red-50 flex items-center justify-center group-hover:bg-red-100 transition-colors">
                      <LogOut className="w-3.5 h-3.5 text-red-400 group-hover:text-red-500" />
                    </span>
                    <span className="text-sm font-semibold tracking-wide">
                      Log out
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
