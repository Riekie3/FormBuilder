"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { FormStatsDto } from "@sfb/shared";
import { AuthGate } from "@/components/AuthGate";
import { DashboardShell } from "@/components/DashboardShell";
import { BarChart } from "@/components/BarChart";
import { useAuth } from "@/context/AuthContext";

// Keys are calendar dates, so format them without shifting time zones.
const label = (key: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00Z`).toLocaleDateString(undefined, {
    ...options,
    timeZone: "UTC",
  });

function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function AnalyticsContent() {
  const { id } = useParams<{ id: string }>();
  const { authFetch } = useAuth();
  const [stats, setStats] = useState<FormStatsDto | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    authFetch(`/api/forms/${id}/stats?tzOffset=${new Date().getTimezoneOffset()}`).then(async (res) => {
      if (!res.ok) return setError(true);
      setStats((await res.json()).stats);
    });
  }, [authFetch, id]);

  const tiles = stats && [
    { name: "Responses", value: String(stats.total), note: stats.archived ? `${stats.archived} archived` : "all time" },
    { name: "Views", value: String(stats.views), note: "visits to the public form" },
    {
      name: "Conversion rate",
      value: stats.conversionRate === null ? "—" : `${Math.round(stats.conversionRate * 100)}%`,
      note: "responses per view",
    },
    { name: "Average time", value: duration(stats.averageSeconds), note: "to complete" },
  ];

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <Link href={`/dashboard/forms/${id}/responses`} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Analytics</h1>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">Couldn&apos;t load analytics.</p>}
      {!stats && !error && <p className="text-sm text-slate-500">Loading...</p>}

      {stats && tiles && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.name} className="card p-4">
                <p className="text-sm text-slate-500 dark:text-slate-400">{t.name}</p>
                <p className="mt-1 text-3xl font-semibold text-slate-900 dark:text-white">{t.value}</p>
                <p className="text-xs text-slate-400">{t.note}</p>
              </div>
            ))}
          </div>
          <BarChart
            title="Responses per day, last 30 days"
            labelEvery={7}
            bars={stats.daily.map((d) => ({ ...d, label: label(d.key, { day: "numeric", month: "short" }) }))}
          />
          <BarChart
            title="Responses per month, last 12 months"
            labelEvery={2}
            bars={stats.monthly.map((m) => ({ ...m, label: label(m.key, { month: "short", year: "2-digit" }) }))}
          />
        </div>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <AuthGate>
      <DashboardShell>
        <AnalyticsContent />
      </DashboardShell>
    </AuthGate>
  );
}
