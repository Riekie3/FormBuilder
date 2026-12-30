"use client";

import Link from "next/link";
import { CircleUser, ClipboardCheck, LayoutGrid, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { ThemeToggle } from "@/components/ThemeToggle";

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50/60 to-transparent dark:from-slate-900 dark:to-slate-950">
      <header className="glass-panel sticky top-0 z-10 border-x-0 border-t-0">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <LayoutGrid className="text-brand-500" size={20} />
            Smart Form Builder
          </Link>
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard/approvals"
              className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <ClipboardCheck size={14} /> Approvals
            </Link>
            {user?.isSuperAdmin && (
              <Link
                href="/dashboard/admin"
                className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                <ShieldCheck size={14} /> Admin
              </Link>
            )}
            <Link
              href="/dashboard/account"
              title="Your account"
              className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-brand-600 dark:text-slate-400"
            >
              <CircleUser size={16} />
              <span className="hidden sm:block">{user?.email}</span>
            </Link>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => logout()}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              aria-label="Log out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
