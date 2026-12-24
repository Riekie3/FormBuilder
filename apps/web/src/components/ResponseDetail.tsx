"use client";

import { useEffect } from "react";
import { Printer, X } from "lucide-react";
import type { FieldDto, ResponseDto } from "@sfb/shared";
import { ResponseAnswers } from "./ResponseAnswers";

interface Props {
  fields: FieldDto[];
  response: ResponseDto;
  printHref: string;
  onClose: () => void;
}

export function ResponseDetail({ fields, response, printHref, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Response"
        className="card flex max-h-[85vh] w-full max-w-xl flex-col text-slate-800 dark:text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <h2 className="font-semibold">{new Date(response.submittedAt).toLocaleString()}</h2>
          <div className="flex items-center gap-2">
            <a href={printHref} target="_blank" rel="noopener" className="btn-secondary text-sm">
              <Printer size={14} /> Print / PDF
            </a>
            <button type="button" onClick={onClose} aria-label="Close" autoFocus className="rounded p-1 text-slate-400">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto p-5">
          <ResponseAnswers fields={fields} response={response} />
        </div>
      </div>
    </div>
  );
}
