"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ActivityDto } from "@sfb/shared";
import { AuthGate } from "@/components/AuthGate";
import { DashboardShell } from "@/components/DashboardShell";
import { useAuth } from "@/context/AuthContext";

function ActivityContent() {
  const { authFetch } = useAuth();
  const [query, setQuery] = useState({ search: "", page: 1 });
  const [data, setData] = useState<{ entries: ActivityDto[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let current = true;
    // A short pause so typing doesn't send a request per letter.
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ page: String(query.page) });
      if (query.search) params.set("search", query.search);
      const res = await authFetch(`/api/admin/activity?${params}`);
      if (!current) return;
      setError(!res.ok);
      if (res.ok) setData(await res.json());
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [authFetch, query]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <Link href="/dashboard/admin" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Activity log</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Who did what. Entries are kept for one year.</p>
        </div>
      </div>

      <input
        value={query.search}
        onChange={(e) => setQuery({ search: e.target.value, page: 1 })}
        placeholder="Search by person, action or name..."
        aria-label="Search activity"
        className="input-field mb-4 max-w-sm"
      />

      {error && <p className="text-sm text-red-600 dark:text-red-400">Couldn&apos;t load the activity log.</p>}
      {data && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <tr>
                {["When", "Who", "Action", "Details"].map((h) => (
                  <th key={h} className="px-4 py-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="text-slate-700 dark:text-slate-300">
              {data.entries.map((e) => (
                <tr key={e.id} className="border-b border-slate-50 last:border-0 dark:border-slate-800/60">
                  <td className="whitespace-nowrap px-4 py-2 text-slate-500 dark:text-slate-400">
                    {new Date(e.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-2" title={e.actorEmail}>
                    {e.actorName}
                  </td>
                  <td className="px-4 py-2">{e.action}</td>
                  <td className="px-4 py-2 break-words">{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.entries.length === 0 && <p className="p-10 text-center text-sm text-slate-500">Nothing to show.</p>}
        </div>
      )}

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-3 text-sm text-slate-500 dark:text-slate-400">
          <button type="button" className="btn-secondary text-sm disabled:opacity-40" disabled={query.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>
            Previous
          </button>
          <span>
            Page {query.page} of {pages}
          </span>
          <button type="button" className="btn-secondary text-sm disabled:opacity-40" disabled={query.page >= pages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

export default function ActivityPage() {
  return (
    <AuthGate>
      <DashboardShell>
        <ActivityContent />
      </DashboardShell>
    </AuthGate>
  );
}
