"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import type { FormDetailDto, ResponseDto } from "@sfb/shared";
import { AuthGate } from "@/components/AuthGate";
import { ResponseAnswers } from "@/components/ResponseAnswers";
import { useAuth } from "@/context/AuthContext";

// The PDF export: a print-ready page saved with the browser's "Save as PDF",
// which handles any language and draws signatures without extra libraries.
function ReportContent() {
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { authFetch } = useAuth();
  const [data, setData] = useState<{ form: FormDetailDto; responses: ResponseDto[]; total: number } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    (async () => {
      const responseId = searchParams.get("responseId");
      const query = new URLSearchParams(searchParams.toString());
      query.set("all", "1");
      const [formRes, listRes] = await Promise.all([
        authFetch(`/api/forms/${id}`),
        authFetch(`/api/forms/${id}/responses${responseId ? `/${responseId}` : `?${query}`}`),
      ]);
      if (!formRes.ok || !listRes.ok) return setError(true);
      const { form } = await formRes.json();
      const body = await listRes.json();
      const responses: ResponseDto[] = responseId ? [body.response] : body.responses;
      setData({ form, responses, total: responseId ? 1 : body.total });
    })();
  }, [authFetch, id, searchParams]);

  if (error) return <p className="p-10 text-center text-sm text-red-600">Couldn&apos;t load this report.</p>;
  if (!data) return <p className="p-10 text-center text-sm text-slate-500">Preparing report...</p>;

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="mb-6 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{data.form.title}</h1>
            <p className="text-sm text-slate-500">
              {data.total} response{data.total === 1 ? "" : "s"}
              {data.total > data.responses.length && ` — showing the newest ${data.responses.length}; narrow the dates for the rest`}
            </p>
          </div>
          <button type="button" onClick={() => window.print()} className="btn-primary text-sm print:hidden">
            <Printer size={16} /> Save as PDF
          </button>
        </div>
        {data.responses.map((response) => (
          <section key={response.id} className="border-t border-slate-200 py-5">
            <h2 className="mb-3 font-medium">{new Date(response.submittedAt).toLocaleString()}</h2>
            <ResponseAnswers fields={data.form.fields} response={response} />
          </section>
        ))}
        {data.responses.length === 0 && <p className="text-sm text-slate-500">No responses match.</p>}
      </div>
    </div>
  );
}

export default function ReportPage() {
  return (
    <AuthGate>
      <Suspense>
        <ReportContent />
      </Suspense>
    </AuthGate>
  );
}
