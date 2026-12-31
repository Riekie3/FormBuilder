"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import type { AdminUserDto } from "@sfb/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";

type Update = { name?: string; email?: string; password?: string; isSuperAdmin?: boolean; active?: boolean; resetTwoFactor?: boolean };

interface Props {
  users: AdminUserDto[];
  selfId: string;
  onCreate: (data: { name: string; email: string; password: string }) => Promise<void>;
  onUpdate: (id: string, data: Update) => Promise<void>;
}

const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

function EditUser({
  user,
  isSelf,
  onSave,
  onCancel,
}: {
  user: AdminUserDto;
  isSelf: boolean;
  onSave: (data: Update) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const [isSuperAdmin, setIsSuperAdmin] = useState(user.isSuperAdmin);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetTwoFactor, setResetTwoFactor] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave({ name, email, ...(isSelf ? {} : { isSuperAdmin, password: password || undefined, resetTwoFactor: resetTwoFactor || undefined }) });
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-2 py-3">
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} required aria-label="Name" className="input-field flex-1" />
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email" className="input-field flex-1" />
      </div>
      {isSelf ? (
        <p className="text-slate-400">
          Change your own password on your{" "}
          <Link href="/dashboard/account" className="underline">
            account page
          </Link>
          .
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            placeholder="New password (leave empty to keep)"
            aria-label="New password"
            className="input-field flex-1"
          />
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={isSuperAdmin} onChange={(e) => setIsSuperAdmin(e.target.checked)} className="h-4 w-4 accent-brand-500" />
            Admin
          </label>
          {user.twoFactor && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={resetTwoFactor} onChange={(e) => setResetTwoFactor(e.target.checked)} className="h-4 w-4 accent-brand-500" />
              Reset 2FA (lost phone)
            </label>
          )}
        </div>
      )}
      {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="btn-primary">
          Save
        </button>
      </div>
    </form>
  );
}

export function UsersSection({ users, selfId, onCreate, onUpdate }: Props) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deactivating, setDeactivating] = useState<AdminUserDto | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({ name, email, password });
      setName("");
      setEmail("");
      setPassword("");
    } catch (err) {
      setError(message(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function setActive(id: string, active: boolean) {
    setError(null);
    try {
      await onUpdate(id, { active });
    } catch (err) {
      setError(message(err));
    }
    setDeactivating(null);
  }

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 dark:text-white">Users</h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Add an account and give the person their password (at least 8 characters).
      </p>
      <form onSubmit={handleCreate} className="mt-4 flex flex-wrap items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Name" className="input-field flex-1" />
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="Email" autoComplete="off" className="input-field flex-1" />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} placeholder="Password" autoComplete="new-password" className="input-field flex-1" />
        <button type="submit" disabled={submitting} className="btn-primary shrink-0">
          <Plus size={16} /> Add user
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      <ul className="mt-4 divide-y divide-slate-100 text-sm text-slate-700 dark:divide-slate-800 dark:text-slate-300">
        {users.map((u) => (
          <li key={u.id}>
            {editing === u.id ? (
              <EditUser
                user={u}
                isSelf={u.id === selfId}
                onCancel={() => setEditing(null)}
                onSave={async (data) => {
                  await onUpdate(u.id, data);
                  setEditing(null);
                }}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className={u.active ? "" : "opacity-60"}>
                  {u.name}{" "}
                  <span className="text-slate-400">
                    ({u.email}){u.isSuperAdmin ? " · admin" : ""}
                    {u.twoFactor ? " · 2FA" : ""}
                    {u.active ? "" : " · deactivated"}
                  </span>
                </span>
                <span className="flex gap-3">
                  <button type="button" onClick={() => setEditing(u.id)} className="text-brand-600 hover:underline dark:text-brand-400">
                    Edit
                  </button>
                  {u.id !== selfId && (
                    <button
                      type="button"
                      onClick={() => (u.active ? setDeactivating(u) : setActive(u.id, true))}
                      className="text-slate-500 hover:underline dark:text-slate-400"
                    >
                      {u.active ? "Deactivate" : "Reactivate"}
                    </button>
                  )}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
      {deactivating && (
        <ConfirmDialog
          title={`Deactivate ${deactivating.name}?`}
          message="They will be signed out and unable to sign in. Their forms stay, and you can reactivate the account later."
          confirmLabel="Deactivate"
          onCancel={() => setDeactivating(null)}
          onConfirm={() => setActive(deactivating.id, false)}
        />
      )}
    </div>
  );
}
