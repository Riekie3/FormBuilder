import type { FieldDto } from "./index";

// Fields refer to each other by id: visibility conditions, {id} formula
// tokens and {id} answer-piping tokens. Whenever ids change (first save of a
// new field, duplicate, import) every one of those has to be rewritten.
export function remapFieldRefs<T extends Pick<FieldDto, "label" | "config">>(field: T, idMap: Map<string, string>): T {
  if (idMap.size === 0) return field;
  const swap = (text: string) => text.replace(/\{([^{}]+)\}/g, (m, id) => (idMap.has(id) ? `{${idMap.get(id)}}` : m));
  const config = { ...field.config };
  for (const key of ["formula", "helpText", "htmlContent", "richText"] as const) {
    const text = config[key];
    if (text) config[key] = swap(text);
  }
  if (config.conditions) {
    config.conditions = config.conditions.map((c) => ({ ...c, fieldId: idMap.get(c.fieldId) ?? c.fieldId }));
  }
  return { ...field, label: swap(field.label), config };
}
