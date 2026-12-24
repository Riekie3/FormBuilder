"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormDetailDto, ResponseDto, ResponsePageDto } from "@sfb/shared";
import { useAuth } from "@/context/AuthContext";
import { toQueryString, type ResponseQueryState } from "@/lib/responseQuery";

const TYPING_DELAY_MS = 300;

export function useResponses(formId: string, filter: ResponseQueryState) {
  const { authFetch } = useAuth();
  const [form, setForm] = useState<FormDetailDto | null>(null);
  const [responses, setResponses] = useState<ResponseDto[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [query, setQuery] = useState({ params: toQueryString(filter), page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Only the newest request may update the screen.
  const requestRef = useRef(0);
  const params = toQueryString(filter);

  // Wait for a pause in typing before searching, and start again at page 1.
  useEffect(() => {
    const timer = setTimeout(
      () => setQuery((prev) => (prev.params === params ? prev : { params, page: 1 })),
      TYPING_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [params]);

  const loadForm = useCallback(async () => {
    const res = await authFetch(`/api/forms/${formId}`);
    if (!res.ok) return setError("Couldn't load responses");
    setForm((await res.json()).form);
  }, [authFetch, formId]);

  useEffect(() => {
    loadForm();
  }, [loadForm]);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setError(null);
    try {
      const res = await authFetch(`/api/forms/${formId}/responses?${query.params}&page=${query.page}`);
      if (!res.ok) throw new Error("Couldn't load responses");
      const body: ResponsePageDto = await res.json();
      if (request !== requestRef.current) return;
      setResponses(body.responses);
      setTotal(body.total);
      setPageSize(body.pageSize);
      // Removing the last row of the last page leaves it empty — step back.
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

  const restoreResponse = useCallback(
    async (responseId: string) => {
      const res = await authFetch(`/api/forms/${formId}/responses/${responseId}/restore`, { method: "POST" });
      if (res.ok) await load();
      else setError("Couldn't restore that response");
    },
    [authFetch, formId, load],
  );

  const setArchiveAfterDays = useCallback(
    async (days: number | null) => {
      const res = await authFetch(`/api/forms/${formId}`, {
        method: "PATCH",
        body: JSON.stringify({ archiveAfterDays: days }),
      });
      if (!res.ok) return setError("Couldn't change auto-archive");
      await Promise.all([loadForm(), load()]);
    },
    [authFetch, formId, load, loadForm],
  );

  const setPage = useCallback((page: number) => setQuery((q) => ({ ...q, page })), []);

  const download = useCallback(
    async (format: "csv" | "xlsx") => {
      const res = await authFetch(`/api/forms/${formId}/responses/export?${params}&format=${format}`);
      if (!res.ok) return setError("Couldn't export responses");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${form?.slug ?? "responses"}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    },
    [authFetch, formId, form?.slug, params],
  );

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
    restoreResponse,
    setArchiveAfterDays,
    download,
  };
}
