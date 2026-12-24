"use client";

import { useState } from "react";

export interface Bar {
  key: string;
  label: string;
  count: number;
}

// Rounds the axis top up to a tidy number so gridline labels read cleanly.
export function niceMax(max: number): number {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((m) => m * step).find((top) => top >= max)!;
}

// A single series, so no legend: the card's title names it. Every value is also
// available on hover/focus and in the table underneath.
export function BarChart({ title, bars, labelEvery }: { title: string; bars: Bar[]; labelEvery: number }) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(Math.max(0, ...bars.map((b) => b.count)));

  return (
    <div className="card p-5">
      <h2 className="mb-4 font-semibold text-slate-900 dark:text-white">{title}</h2>
      <div className="flex gap-2 text-xs text-slate-400">
        <div className="flex h-40 flex-col justify-between text-right tabular-nums">
          <span className="-translate-y-2">{top}</span>
          <span>{top / 2}</span>
          <span className="translate-y-2">0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-40" onMouseLeave={() => setActive(null)}>
            {[0, 50, 100].map((y) => (
              <div key={y} className="absolute inset-x-0 border-t border-slate-100 dark:border-slate-800" style={{ top: `${y}%` }} />
            ))}
            <div className="relative flex h-full gap-0.5">
              {bars.map((bar, i) => (
                // The whole column is the hover target, not just the bar.
                <button
                  key={bar.key}
                  type="button"
                  aria-label={`${bar.label}: ${bar.count}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="flex h-full flex-1 items-end justify-center"
                >
                  <span
                    className={`w-full max-w-6 rounded-t ${active === i ? "bg-brand-700 dark:bg-brand-300" : "bg-brand-500 dark:bg-brand-400"}`}
                    style={{ height: `${(bar.count / top) * 100}%` }}
                  />
                </button>
              ))}
            </div>
            {active !== null && (
              <div
                role="status"
                className="pointer-events-none absolute -top-3 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-700 shadow-md dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                style={{ left: `clamp(3rem, ${((active + 0.5) / bars.length) * 100}%, calc(100% - 3rem))` }}
              >
                {bars[active].label}: <strong>{bars[active].count}</strong>
              </div>
            )}
          </div>
          <div className="mt-1 flex gap-0.5">
            {bars.map((bar, i) => (
              <span key={bar.key} className="relative h-4 flex-1">
                {(bars.length - 1 - i) % labelEvery === 0 && (
                  <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{bar.label}</span>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="mt-3 text-sm text-slate-600 dark:text-slate-300">
        <summary className="cursor-pointer text-xs text-slate-400">Show as table</summary>
        <table className="mt-2 w-full max-w-xs tabular-nums">
          <tbody>
            {bars.map((bar) => (
              <tr key={bar.key}>
                <td>{bar.label}</td>
                <td className="text-right">{bar.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
