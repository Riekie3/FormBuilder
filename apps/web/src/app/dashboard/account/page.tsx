"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { DashboardShell } from "@/components/DashboardShell";
import { TwoFactorSection } from "@/components/TwoFactorSection";
import { useAuth } from "@/context/AuthContext";

function AccountContent() {
  const { user, authFetch } = useAuth();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [repeat, setRepeat] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== repeat) return setResult({ ok: false, text: "The new passwords don't match" });
    setSaving(true);
    setResult(null);
    const res = await authFetch("/api/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    setSaving(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return setResult({ ok: false, text: body.error ?? "Couldn't change your password" });
    }
    setCurrent("");
    setNew("");
    setRepeat("");
    setResult({ ok: true, text: "Password changed. Your other devices have been signed out." });
  }

  const field = (label: string, value: string, onChange: (v: string) => void, autoComplete: string, minLength?: number) => (
    <label className="block text-sm text-slate-600 dark:text-slate-300">
      {label}
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        minLength={minLength}
        autoComplete={autoComplete}
        className="input-field mt-1"
      />
    </label>
  );

  return (
    <div className="mx-auto max-w-md">
      <div className="mb-6 flex items-center gap-3">
        <Link href="/dashboard" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Your account</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {user?.name} · {user?.email}
          </p>
        </div>
      </div>
      <form onSubmit={handleSubmit} className="card space-y-4 p-5">
        <h2 className="font-semibold text-slate-900 dark:text-white">Change password</h2>
        {field("Current password", currentPassword, setCurrent, "current-password")}
        {field("New password (at least 8 characters)", newPassword, setNew, "new-password", 8)}
        {field("Repeat new password", repeat, setRepeat, "new-password", 8)}
        {result && (
          <p role="status" className={`text-sm ${result.ok ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
            {result.text}
          </p>
        )}
        <button type="submit" disabled={saving} className="btn-primary">
          Change password
        </button>
      </form>
      <TwoFactorSection />
    </div>
  );
}

export default function AccountPage() {
  return (
    <AuthGate>
      <DashboardShell>
        <AccountContent />
      </DashboardShell>
    </AuthGate>
  );
}
