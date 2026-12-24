"use client";

import { Plus, Search, X } from "lucide-react";
import { isLayoutField, type FieldDto, type ResponseFilter } from "@sfb/shared";
import { EMPTY_QUERY, type ResponseQueryState } from "@/lib/responseQuery";

interface Props {
  fields: FieldDto[];
  value: ResponseQueryState;
  onChange: (next: ResponseQueryState) => void;
}

export function ResponseFilters({ fields, value, onChange }: Props) {
  // Signatures are images; there is no text to match.
  const columns = fields.filter((f) => !isLayoutField(f.type) && f.type !== "SIGNATURE");
  const set = (patch: Partial<ResponseQueryState>) => onChange({ ...value, ...patch });
  const setFilter = (index: number, filter: ResponseFilter) =>
    set({ filters: value.filters.map((f, i) => (i === index ? filter : f)) });
  const active = value.search || value.from || value.to || value.filters.length > 0;

  return (
    <div className="mb-4 space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full max-w-xs">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={value.search}
            onChange={(e) => set({ search: e.target.value })}
            placeholder="Search responses..."
            aria-label="Search responses"
            className="input-field pl-9"
          />
        </div>
        {(["from", "to"] as const).map((key) => (
          <label key={key} className="text-xs text-slate-500 dark:text-slate-400">
            {key === "from" ? "From" : "To"}
            <input type="date" value={value[key]} onChange={(e) => set({ [key]: e.target.value })} className="input-field mt-1" />
          </label>
        ))}
        <button
          type="button"
          disabled={columns.length === 0 || value.filters.length >= 10}
          onClick={() => set({ filters: [...value.filters, { fieldId: columns[0].id, value: "" }] })}
          className="btn-secondary text-sm"
        >
          <Plus size={14} /> Column filter
        </button>
        {active && (
          <button type="button" onClick={() => onChange({ ...EMPTY_QUERY, archived: value.archived })} className="text-sm text-slate-500 underline">
            Clear
          </button>
        )}
      </div>

      {value.filters.map((filter, index) => {
        const field = columns.find((f) => f.id === filter.fieldId);
        return (
          <div key={index} className="flex max-w-xl items-center gap-2">
            <select
              aria-label="Column"
              value={filter.fieldId}
              onChange={(e) => setFilter(index, { fieldId: e.target.value, value: "" })}
              className="input-field flex-1"
            >
              {columns.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            {field?.config.options ? (
              <select
                aria-label="Value"
                value={filter.value}
                onChange={(e) => setFilter(index, { ...filter, value: e.target.value })}
                className="input-field flex-1"
              >
                <option value="">Any</option>
                {field.config.options.map((o) => (
                  <option key={o.id} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Value"
                value={filter.value}
                onChange={(e) => setFilter(index, { ...filter, value: e.target.value })}
                placeholder="Contains..."
                className="input-field flex-1"
              />
            )}
            <button
              type="button"
              aria-label="Remove filter"
              onClick={() => set({ filters: value.filters.filter((_, i) => i !== index) })}
              className="rounded p-1 text-slate-400 hover:text-red-600"
            >
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
