// Shared types used by both apps/api and apps/web.
// Keep this dependency-free (no Prisma/Express/React imports) so both apps can import it directly.

export { evaluateFormula } from "./formula";
export { remapFieldRefs } from "./refs";
export { displayAnswerValue } from "./display";

export const FIELD_TYPES = [
  "TEXT",
  "PARAGRAPH",
  "EMAIL",
  "NUMBER",
  "PHONE",
  "DATE",
  "DROPDOWN",
  "RADIO",
  "CHECKBOX",
  "ADDRESS",
  "RATING",
  "SIGNATURE",
  "DIVIDER",
  "HEADING",
  "HTML_BLOCK",
  "HIDDEN",
  "RICH_TEXT",
  "CALCULATION",
  "PAGE_BREAK",
  "MATRIX",
  "REPEATER",
  "SECTION",
  "LOOKUP",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldOption {
  id: string;
  label: string;
  value: string;
}

export interface FieldConfig {
  placeholder?: string;
  helpText?: string;
  options?: FieldOption[]; // DROPDOWN, RADIO, CHECKBOX
  min?: number; // NUMBER
  max?: number; // NUMBER
  maxRating?: number; // RATING — default 5
  htmlContent?: string; // HTML_BLOCK — sanitized at render time, never trusted raw
  richText?: string; // RICH_TEXT — a small safe markdown subset (bold/italic/links/newlines)
  defaultValue?: string; // HIDDEN — the constant value submitted with the form
  formula?: string; // CALCULATION — e.g. "{fieldId1} + {fieldId2} * 2"
  precision?: number; // CALCULATION — decimal places to round to, default 2
  // Shown only when ALL conditions evaluate true against the visitor's
  // current answers. Absent/empty = always shown. Not offered on PAGE_BREAK
  // fields (they're a structural marker, not visitor-facing content).
  conditions?: FieldCondition[];
  matrixRows?: FieldOption[]; // MATRIX — one row per item being rated; `value` unused, id/label only
  matrixColumns?: FieldOption[]; // MATRIX — the answer options shown across the top of every row
  // The public form's URL query-string parameter name that pre-fills this
  // field, e.g. prefillKey "ref" + visiting /f/slug?ref=newsletter sets this
  // field's initial value to "newsletter". Unset = no pre-fill. Purely a
  // client-side rendering concern — the server never reads or validates it
  // beyond generic string bounds.
  prefillKey?: string;
  minLength?: number; // TEXT, PARAGRAPH
  maxLength?: number; // TEXT, PARAGRAPH
  // A fixed, pre-vetted content-shape check — deliberately not a
  // user-authored regex. A form-builder-supplied pattern evaluated on every
  // public submission would be a real ReDoS vector (catastrophic
  // backtracking); a closed set of hand-picked, linear-time patterns has no
  // such risk. TEXT only.
  format?: "any" | "letters" | "numbers" | "alphanumeric";
  repeaterColumns?: FieldOption[]; // REPEATER — the line-items table's columns; `value` unused like matrixRows
  // How much of the page's width this field's card occupies — lets two
  // "half" fields (or three "third" fields) sit side by side on one row
  // instead of every field always taking the full row. Unset = "full".
  width?: "full" | "half" | "third";
  // LOOKUP — which of the form's named reference lists (Form.lookupDatasets)
  // this field autocompletes against. Unset = no suggestions offered, but
  // the field still behaves as a plain text field.
  lookupDatasetId?: string;
}

// A named reference list a form owner pastes or uploads (one value per
// line, or a single-column CSV) — scoped to one form, not shared globally,
// but reusable by any number of Lookup fields within that same form. e.g.
// a "Companies" list a "Employer" field and a "Referred by" field both
// suggest from.
export interface LookupDataset {
  id: string;
  name: string;
  values: string[];
}

export interface FieldCondition {
  fieldId: string; // the other field whose answer is checked
  operator: "equals" | "not_equals" | "contains";
  value: string;
}

// Divider/Heading/HTML Block/Rich Text/Page Break/Section are content or
// structure, not input — they never collect a value and can never be marked
// required.
export function isLayoutField(type: FieldType): boolean {
  return (
    type === "DIVIDER" ||
    type === "HEADING" ||
    type === "HTML_BLOCK" ||
    type === "RICH_TEXT" ||
    type === "PAGE_BREAK" ||
    type === "SECTION"
  );
}

// Calculation derives its value from other fields — the visitor never types
// into it directly, so it's exempt from required-field validation too.
export function isComputedField(type: FieldType): boolean {
  return type === "CALCULATION";
}

// A PAGE_BREAK field never renders as visitor-facing content — it only marks
// where one page of a multi-page form ends and the next begins.
export function isPageBreak(type: FieldType): boolean {
  return type === "PAGE_BREAK";
}

// Evaluates a field's conditional-visibility rules against the visitor's
// current answers (keyed by fieldId). Used identically by the client (to
// decide what to render) and the server (to decide what's actually required),
// so the two can never disagree about what was "shown".
export function isFieldVisible(field: Pick<FieldDto, "config">, values: Record<string, string>): boolean {
  const conditions = field.config.conditions;
  if (!conditions || conditions.length === 0) return true;
  return conditions.every((c) => {
    const actual = values[c.fieldId] ?? "";
    switch (c.operator) {
      case "equals":
        return actual === c.value;
      case "not_equals":
        return actual !== c.value;
      case "contains":
        return actual.includes(c.value);
      default:
        return true;
    }
  });
}

// A Section field groups every field that follows it, up to the next
// Section or Page Break — its own condition (evaluated the same way any
// other field's condition is) gates the whole group at once, instead of the
// form builder having to repeat that condition on every field inside it.
// Sections deliberately don't span a page break: PAGE_BREAK always resets
// the group back open, since a section reads as one visual screen's worth
// of grouped content, not something spanning multiple pages.
//
// Returns the set of field ids actually visible to the visitor, considering
// both a field's own condition and its enclosing section's. Used identically
// by the client (what to render) and the server (what's actually required),
// so the two can't disagree about what the visitor saw.
export function computeVisibleFieldIds(fields: FieldDto[], values: Record<string, string>): Set<string> {
  const visible = new Set<string>();
  let sectionOpen = true;
  for (const field of fields) {
    if (field.type === "SECTION") {
      sectionOpen = isFieldVisible(field, values);
      if (sectionOpen) visible.add(field.id);
      continue;
    }
    if (field.type === "PAGE_BREAK") {
      sectionOpen = true;
      visible.add(field.id);
      continue;
    }
    if (sectionOpen && isFieldVisible(field, values)) visible.add(field.id);
  }
  return visible;
}

// A Matrix field stores one answer per row as JSON: { [rowId]: columnValue }.
// "Required" means every row needs an answer, not just that the field has
// *some* value — a visitor who only rated 2 of 5 rows hasn't really answered it.
export function isMatrixAnswerComplete(rows: FieldOption[], rawValue: string | undefined): boolean {
  if (!rawValue) return false;
  let answers: Record<string, string>;
  try {
    answers = JSON.parse(rawValue) as Record<string, string>;
  } catch {
    return false;
  }
  return rows.length > 0 && rows.every((row) => !!answers[row.id]);
}

// A Repeater (line-items table) field stores its answer as a JSON array of
// row objects: [{ [columnId]: value }, ...]. "Required" here just means at
// least one row exists — not that every cell in it is filled — since a
// visitor who added one line item has meaningfully answered the field even
// if they left an optional column blank on that row.
export function isRepeaterAnswerComplete(rawValue: string | undefined): boolean {
  if (!rawValue) return false;
  let rows: unknown;
  try {
    rows = JSON.parse(rawValue);
  } catch {
    return false;
  }
  return Array.isArray(rows) && rows.length > 0;
}

// An Address is stored as JSON, so an all-blank one is still a non-empty
// string — at least one part has to be filled in to count.
function isAddressAnswerComplete(rawValue: string | undefined): boolean {
  if (!rawValue) return false;
  try {
    return Object.values(JSON.parse(rawValue) as Record<string, string>).some((v) => String(v).trim());
  } catch {
    return false;
  }
}

// Whether `value` counts as a real answer to `field`, for required-field
// validation. Almost every type is just "non-empty string", but Matrix needs
// every row answered and Repeater needs at least one row — used identically
// by the client (what to flag) and the server (what to actually reject), so
// the two can't disagree.
export function isFieldAnswerComplete(field: Pick<FieldDto, "type" | "config">, value: string | undefined): boolean {
  if (field.type === "MATRIX") return isMatrixAnswerComplete(field.config.matrixRows ?? [], value);
  if (field.type === "REPEATER") return isRepeaterAnswerComplete(value);
  if (field.type === "ADDRESS") return isAddressAnswerComplete(value);
  return !!value?.trim();
}

// Fixed, linear-time patterns only — never a form-builder-supplied regex.
// A user-authored pattern evaluated on every public submission would be a
// real ReDoS vector (catastrophic backtracking is easy to write by
// accident, not just maliciously); this closed set has no such risk.
const FORMAT_PATTERNS: Record<string, RegExp> = {
  letters: /^[A-Za-z\s]+$/,
  numbers: /^[0-9]+$/,
  alphanumeric: /^[A-Za-z0-9]+$/,
};
const FORMAT_LABELS: Record<string, string> = {
  letters: "letters only",
  numbers: "numbers only",
  alphanumeric: "letters and numbers only",
};
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Format/length/range constraints beyond plain required-ness — e.g. a Number
// field's configured min/max, or a Text field's min/max length and content
// shape. Only checked when a value is actually present; an empty optional
// field is a required-ness question, not a format one, so this always
// returns null for "". Used identically by the client (what to flag inline)
// and the server (what to actually reject) so the two can't disagree.
export function getFieldValidationError(field: Pick<FieldDto, "type" | "config">, value: string): string | null {
  if (!value) return null;
  const { type, config } = field;

  if (type === "TEXT" || type === "PARAGRAPH") {
    if (config.minLength !== undefined && value.length < config.minLength) {
      return `Must be at least ${config.minLength} characters`;
    }
    if (config.maxLength !== undefined && value.length > config.maxLength) {
      return `Must be at most ${config.maxLength} characters`;
    }
  }

  if (type === "TEXT" && config.format && config.format !== "any") {
    const pattern = FORMAT_PATTERNS[config.format];
    if (pattern && !pattern.test(value)) {
      return `Must contain ${FORMAT_LABELS[config.format]}`;
    }
  }

  if (type === "NUMBER") {
    const n = Number(value);
    if (Number.isNaN(n)) return "Must be a number";
    if (config.min !== undefined && n < config.min) return `Must be at least ${config.min}`;
    if (config.max !== undefined && n > config.max) return `Must be at most ${config.max}`;
  }

  // Choice answers must be one of the configured options.
  const allowed = config.options?.map((o) => o.value);
  if (allowed && (type === "DROPDOWN" || type === "RADIO") && !allowed.includes(value)) {
    return "Choose one of the listed options";
  }
  // Checkbox answers are comma-joined; forms saved before commas were
  // stripped from option values can't be split reliably, so skip those.
  if (allowed && type === "CHECKBOX" && !allowed.some((v) => v.includes(","))) {
    if (!value.split(",").every((v) => allowed.includes(v))) return "Choose from the listed options";
  }

  if (type === "RATING") {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > (config.maxRating ?? 5)) return "Choose a rating from the scale";
  }

  if (type === "SIGNATURE" && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value)) {
    return "Signature is not a valid image";
  }
  if (type !== "SIGNATURE" && value.length > 10000) return "Answer is too long";

  if (type === "EMAIL" && !EMAIL_PATTERN.test(value)) {
    return "Must be a valid email address";
  }

  return null;
}

export interface FieldDto {
  id: string;
  type: FieldType;
  label: string;
  required: boolean;
  order: number;
  config: FieldConfig;
}

export type FormStatus = "DRAFT" | "PUBLISHED";

export interface FormSummaryDto {
  id: string;
  title: string;
  slug: string;
  status: FormStatus;
  responseCount: number;
  // Free-text tag/identifier (e.g. a SKU or reference code) — purely for the
  // form owner's own organization, not shown to public form visitors.
  productCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  // What the *current* user can do with this form — lets the UI hide
  // Edit/Delete for forms granted via a view-only role.
  canEdit: boolean;
  canDelete: boolean;
  // Owner or super admin only: approval settings and moving departments.
  canManage: boolean;
  // Opt-in, single-level approval (Phase 3) — only settable when the form
  // has a department, since the approver role is resolved against it.
  requiresApproval: boolean;
  approverRoleId: string | null;
  approverRoleName: string | null;
  // Can the *current* user decide on this form's pending responses?
  canApprove: boolean;
  pendingCount: number;
  // "Conversational" display: one real question per page instead of the
  // PAGE_BREAK-grouped layout — see the Form model for the full rule.
  oneQuestionPerPage: boolean;
  // Responses older than this are moved to the archive. Null = never.
  archiveAfterDays: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface FormDetailDto extends FormSummaryDto {
  description: string | null;
  fields: FieldDto[];
  lookupDatasets: LookupDataset[];
}

export interface PublicFormDto {
  id: string;
  title: string;
  description: string | null;
  fields: FieldDto[];
  requiresApproval: boolean;
  oneQuestionPerPage: boolean;
  lookupDatasets: LookupDataset[];
}

export interface AnswerDto {
  fieldId: string;
  value: string;
}

export type ResponseStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ResponseDto {
  id: string;
  submittedAt: string;
  answers: AnswerDto[];
  status: ResponseStatus | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  archivedAt: string | null;
}

export interface ResponseFilter {
  fieldId: string;
  value: string;
}

export interface FormStatsDto {
  total: number;
  archived: number;
  views: number;
  // Submissions per view, counting only since views started being recorded.
  conversionRate: number | null;
  averageSeconds: number | null;
  daily: { key: string; count: number }[];
  monthly: { key: string; count: number }[];
}

export interface ResponsePageDto {
  responses: ResponseDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PendingApprovalDto {
  responseId: string;
  formId: string;
  formTitle: string;
  submittedAt: string;
  answers: AnswerDto[];
  fields: FieldDto[];
}

export interface AuthUserDto {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  twoFactorEnabled: boolean;
}

export interface DepartmentDto {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleDto {
  id: string;
  name: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MembershipDto {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  departmentId: string;
  departmentName: string;
  roleId: string;
  roleName: string;
  createdAt: string;
}

export interface AdminUserDto {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  active: boolean;
  twoFactor: boolean;
}

export interface ActivityDto {
  id: string;
  createdAt: string;
  actorName: string;
  actorEmail: string;
  action: string;
  detail: string;
}

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "Text Field",
  PARAGRAPH: "Paragraph",
  EMAIL: "Email",
  NUMBER: "Number",
  PHONE: "Phone",
  DATE: "Date",
  DROPDOWN: "Dropdown",
  RADIO: "Radio",
  CHECKBOX: "Checkbox",
  ADDRESS: "Address",
  RATING: "Rating",
  SIGNATURE: "Signature",
  DIVIDER: "Divider",
  HEADING: "Heading",
  HTML_BLOCK: "HTML Block",
  HIDDEN: "Hidden Field",
  RICH_TEXT: "Rich Text",
  CALCULATION: "Calculation",
  PAGE_BREAK: "Page Break",
  MATRIX: "Matrix",
  REPEATER: "Line Items",
  SECTION: "Section",
  LOOKUP: "Lookup",
};

export function fieldSupportsOptions(type: FieldType): boolean {
  return type === "DROPDOWN" || type === "RADIO" || type === "CHECKBOX";
}
