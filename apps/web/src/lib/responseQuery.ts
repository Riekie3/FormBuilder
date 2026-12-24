import type { ResponseFilter } from "@sfb/shared";

export interface ResponseQueryState {
  search: string;
  // Calendar days as typed into a date input ("2026-03-09"), or "".
  from: string;
  to: string;
  filters: ResponseFilter[];
  archived: boolean;
}

export const EMPTY_QUERY: ResponseQueryState = { search: "", from: "", to: "", filters: [], archived: false };

// The dates mean whole days where the viewer is, so convert here.
export function toQueryString(query: ResponseQueryState, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams(extra);
  if (query.search) params.set("search", query.search);
  if (query.from) params.set("from", new Date(`${query.from}T00:00:00`).toISOString());
  if (query.to) params.set("to", new Date(`${query.to}T23:59:59.999`).toISOString());
  const filters = query.filters.filter((f) => f.value !== "");
  if (filters.length > 0) params.set("filters", JSON.stringify(filters));
  if (query.archived) params.set("archived", "1");
  return params.toString();
}
