"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArchiveRestore, ArrowLeft, BarChart3, Download, FileText, Trash2 } from "lucide-react";
import { isLayoutField, type ResponseDto } from "@sfb/shared";
import { AuthGate } from "@/components/AuthGate";
import { DashboardShell } from "@/components/DashboardShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ResponseDetail } from "@/components/ResponseDetail";
import { ResponseFilters } from "@/components/ResponseFilters";
import { useResponses } from "@/hooks/useResponses";
import { displayAnswerValue } from "@/lib/displayAnswerValue";
import { EMPTY_QUERY, toQueryString } from "@/lib/responseQuery";
import { StatusBadge } from "@/components/StatusBadge";

const ARCHIVE_CHOICES = [30, 90, 180, 365];

function ResponsesContent() {
  const params = useParams<{ id: string }>();
  const [filter, setFilter] = useState(EMPTY_QUERY);
  const {
    form,
    responses,
    total,
    page,
    pageCount,
    setPage,
    loading,
    error,
    deleteResponse,
    restoreResponse,
    setArchiveAfterDays,
    download,
  } = useResponses(params.id, filter);
  const [responsePendingDelete, setResponsePendingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState<ResponseDto | null>(null);

  // Headings, page breaks and text blocks never have answers.
  const orderedFields = (form?.fields ?? []).filter((f) => !isLayoutField(f.type));
  const reportBase = `/dashboard/forms/${params.id}/report`;
  const archiveDays = form?.archiveAfterDays ?? null;

  async function handleConfirmDelete() {
    if (!responsePendingDelete) return;
    setDeleting(true);
    try {
      await deleteResponse(responsePendingDelete);
      setResponsePendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">{form?.title ?? "Responses"}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {total} {filter.archived ? "archived " : ""}response{total === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/dashboard/forms/${params.id}/analytics`} className="btn-secondary text-sm">
            <BarChart3 size={16} /> Analytics
          </Link>
          <button type="button" onClick={() => download("csv")} className="btn-secondary text-sm">
            <Download size={16} /> CSV
          </button>
          <button type="button" onClick={() => download("xlsx")} className="btn-secondary text-sm">
            <Download size={16} /> Excel
          </button>
          <a href={`${reportBase}?${toQueryString(filter)}`} target="_blank" rel="noopener" className="btn-secondary text-sm">
            <FileText size={16} /> PDF
          </a>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex gap-1" role="group" aria-label="Which responses">
          {[false, true].map((archived) => (
            <button
              key={String(archived)}
              type="button"
              aria-pressed={filter.archived === archived}
              onClick={() => setFilter({ ...filter, archived })}
              className={`rounded-full px-4 py-1.5 ${
                filter.archived === archived ? "bg-brand-500 text-white" : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {archived ? "Archived" : "Active"}
            </button>
          ))}
        </div>
        {form?.canManage && (
          <label className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            Auto-archive
            <select
              value={archiveDays ?? ""}
              onChange={(e) => setArchiveAfterDays(e.target.value ? Number(e.target.value) : null)}
              className="input-field w-auto"
            >
              <option value="">Never</option>
              {[...new Set([...ARCHIVE_CHOICES, ...(archiveDays ? [archiveDays] : [])])].map((days) => (
                <option key={days} value={days}>
                  After {days} days
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <ResponseFilters fields={form?.fields ?? []} value={filter} onChange={setFilter} />

      {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {loading ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Loading responses...</p>
      ) : responses.length === 0 ? (
        <div className="card p-16 text-center text-sm text-slate-500 dark:text-slate-400">No responses to show.</div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-medium">Submitted</th>
                {form?.requiresApproval && <th className="px-4 py-3 font-medium">Status</th>}
                {orderedFields.map((field) => (
                  <th key={field.id} className="px-4 py-3 font-medium">
                    {field.label}
                  </th>
                ))}
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {responses.map((response) => {
                const byField = new Map(response.answers.map((a) => [a.fieldId, a.value]));
                return (
                  <tr
                    key={response.id}
                    onClick={() => setOpen(response)}
                    className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500 dark:text-slate-400">
                      {/* The keyboard way to open a row. */}
                      <button type="button" className="underline decoration-dotted underline-offset-4">
                        {new Date(response.submittedAt).toLocaleString()}
                      </button>
                    </td>
                    {form?.requiresApproval && (
                      <td className="px-4 py-3">{response.status && <StatusBadge status={response.status} />}</td>
                    )}
                    {orderedFields.map((field) => (
                      <td key={field.id} className="max-w-xs truncate px-4 py-3 text-slate-700 dark:text-slate-300">
                        {displayAnswerValue(field, byField.get(field.id))}
                      </td>
                    ))}
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      {response.archivedAt && form?.canEdit && (
                        <button
                          type="button"
                          onClick={() => restoreResponse(response.id)}
                          className="rounded p-1 text-slate-400 hover:text-brand-600"
                          aria-label="Restore response"
                          title="Restore"
                        >
                          <ArchiveRestore size={14} />
                        </button>
                      )}
                      {form?.canDelete && (
                        <button
                          type="button"
                          onClick={() => setResponsePendingDelete(response.id)}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                          aria-label="Delete response"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <div className="mt-4 flex items-center justify-end gap-3 text-sm text-slate-500 dark:text-slate-400">
          <button type="button" className="btn-secondary text-sm disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {pageCount}
          </span>
          <button type="button" className="btn-secondary text-sm disabled:opacity-40" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}

      {open && form && (
        <ResponseDetail
          fields={form.fields}
          response={open}
          printHref={`${reportBase}?responseId=${open.id}`}
          onClose={() => setOpen(null)}
        />
      )}

      {responsePendingDelete && (
        <ConfirmDialog
          title="Delete this response?"
          message="This response will be permanently deleted. This cannot be undone."
          confirmLabel={deleting ? "Deleting..." : "Delete"}
          onCancel={() => setResponsePendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}
    </div>
  );
}

export default function ResponsesPage() {
  return (
    <AuthGate>
      <DashboardShell>
        <ResponsesContent />
      </DashboardShell>
    </AuthGate>
  );
}
