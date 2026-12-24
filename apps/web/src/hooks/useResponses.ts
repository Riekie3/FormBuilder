"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormDetailDto, ResponseDto, ResponsePageDto } from "@sfb/shared";
import { useAuth } from "@/context/AuthContext";

const SEARCH_DELAY_MS = 300;

export function useResponses(formId: string, search: string) {
  const { authFetch } = useAuth();
  const [form, setForm] = useState<FormDetailDto | null>(null);
  const [responses, setResponses] = useState<ResponseDto[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [query, setQuery] = useState({ search, page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Only the newest request may update the screen.
  const requestRef = useRef(0);

  // Wait for a pause in typing before searching, and start again at page 1.
  useEffect(() => {
    const timer = setTimeout(
      () => setQuery((prev) => (prev.search === search ? prev : { search, page: 1 })),
      SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    authFetch(`/api/forms/${formId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const body = await res.json();
        if (!cancelled) setForm(body.form);
      })
      .catch(() => !cancelled && setError("Couldn't load responses"));
    return () => {
      cancelled = true;
    };
  }, [authFetch, formId]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setError(null);
    try {
      const params = new URLSearchParams({ search: query.search, page: String(query.page) });
      const res = await authFetch(`/api/forms/${formId}/responses?${params}`);
      if (!res.ok) throw new Error("Couldn't load responses");
      const body: ResponsePageDto = await res.json();
      if (request !== requestRef.current) return;
      setResponses(body.responses);
      setTotal(body.total);
      setPageSize(body.pageSize);
      // Deleting the last row of the last page leaves it empty — step back.
      if (body.responses.length === 0 && body.page > 1) setQuery((q) => ({ ...q, page: q.page - 1 }));
    } catch (err) {
      if (request === requestRef.current) setError(err instanceof Error ? err.message : "Couldn't load responses");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [authFetch, formId, query]);

  useEffect(() => {
    load();
  }, [load]);

  const deleteResponse = useCallback(
    async (responseId: string) => {
      const res = await authFetch(`/api/forms/${formId}/responses/${responseId}`, { method: "DELETE" });
      if (res.ok) await load();
    },
    [authFetch, formId, load],
  );

  const setPage = useCallback((page: number) => setQuery((q) => ({ ...q, page })), []);

  const exportCsv = useCallback(async () => {
    const res = await authFetch(`/api/forms/${formId}/responses/export`);
    if (!res.ok) throw new Error("Couldn't export responses");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${form?.slug ?? "responses"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [authFetch, formId, form?.slug]);

  return {
    form,
    responses,
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    setPage,
    loading,
    error,
    deleteResponse,
    exportCsv,
    reload: load,
  };
}
