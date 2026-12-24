import { isLayoutField, type FieldDto, type ResponseDto } from "@sfb/shared";
import { displayAnswerValue } from "@/lib/displayAnswerValue";

const STATUS = { PENDING: "Pending approval", APPROVED: "Approved", REJECTED: "Rejected" };

// One response in full: long text wraps and signatures show as pictures.
export function ResponseAnswers({ fields, response }: { fields: FieldDto[]; response: ResponseDto }) {
  const byField = new Map(response.answers.map((a) => [a.fieldId, a.value]));

  return (
    <dl className="space-y-3 text-sm">
      {response.status && (
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Status</dt>
          <dd>
            {STATUS[response.status]}
            {response.decidedByName && ` by ${response.decidedByName}`}
            {response.decisionComment && ` — ${response.decisionComment}`}
          </dd>
        </div>
      )}
      {fields
        .filter((f) => !isLayoutField(f.type))
        .map((field) => {
          const raw = byField.get(field.id);
          return (
            <div key={field.id} className="break-inside-avoid">
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{field.label}</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words">
                {field.type === "SIGNATURE" && raw?.startsWith("data:image/png;base64,") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={raw} alt="Signature" className="max-w-xs rounded-lg border border-slate-200 bg-white" />
                ) : (
                  displayAnswerValue(field, raw) || <span className="text-slate-400">—</span>
                )}
              </dd>
            </div>
          );
        })}
    </dl>
  );
}
