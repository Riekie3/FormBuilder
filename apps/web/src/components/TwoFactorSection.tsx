"use client";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";

export function TwoFactorSection() {
  const { user, authFetch, reloadUser } = useAuth();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = user?.twoFactorEnabled;

  async function send(path: string, body: object) {
    setBusy(true);
    setError(null);
    const res = await authFetch(`/api/auth/2fa/${path}`, { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    const result = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (res.ok) return result;
    setError(result.error ?? "Something went wrong");
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (enabled) {
      if (!(await send("disable", { password, code }))) return;
      setPassword("");
      setCode("");
      setRecovery(null);
    } else if (setup) {
      const result = await send("enable", { code });
      if (!result) return;
      setRecovery(result.recoveryCodes);
      setSetup(null);
      setCode("");
    } else {
      const result = await send("setup", { password });
      if (!result) return;
      setSetup(result);
      setPassword("");
      return;
    }
    await reloadUser();
  }

  const input = (label: string, value: string, onChange: (v: string) => void, type: string, autoComplete: string) => (
    <label className="block text-sm text-slate-600 dark:text-slate-300">
      {label}
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} required autoComplete={autoComplete} className="input-field mt-1" />
    </label>
  );

  return (
    <form onSubmit={handleSubmit} className="card mt-4 space-y-4 p-5">
      <div>
        <h2 className="font-semibold text-slate-900 dark:text-white">Two-factor sign-in</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {enabled
            ? "On. Signing in needs a code from your authenticator app."
            : "Off. Turn it on to require a code from your phone as well as your password."}
        </p>
      </div>

      {recovery && (
        <div role="status" className="rounded-xl border border-amber-300 p-4 text-sm text-slate-700 dark:border-amber-700 dark:text-slate-200">
          <p className="font-medium">Save these recovery codes now. They won&apos;t be shown again.</p>
          <p className="mt-1 text-slate-500 dark:text-slate-400">Each works once, if you lose your phone.</p>
          <ul className="mt-2 grid grid-cols-2 gap-1 font-mono">
            {recovery.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {setup && (
        <div className="text-sm text-slate-600 dark:text-slate-300">
          <p>Scan this with an authenticator app, then enter the 6-digit code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} className="my-3 rounded-lg" />
          <p>
            Can&apos;t scan? Enter this key: <code className="break-all font-mono">{setup.secret}</code>
          </p>
        </div>
      )}

      {!setup && input(enabled ? "Your password" : "Your password, to start", password, setPassword, "password", "current-password")}
      {(setup || enabled) &&
        input(enabled ? "Code from your app, or a recovery code" : "6-digit code", code, setCode, "text", "one-time-code")}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={enabled ? "btn-secondary" : "btn-primary"}>
          {enabled ? "Turn off" : setup ? "Turn on" : "Set up"}
        </button>
        {setup && (
          <button type="button" onClick={() => setSetup(null)} className="btn-secondary">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
