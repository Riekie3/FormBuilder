import type { FieldDto } from "@sfb/shared";

// Identifies "more of the same typing" so a run of keystrokes is one undo step.
// Returns null for edits that should always be their own step (toggles,
// adding/removing an option, changing several things at once).
export function typingSignature(field: FieldDto, patch: Partial<FieldDto>): string | null {
  const changed: [string, unknown, unknown][] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (key === "config") {
      const before = field.config as Record<string, unknown>;
      const after = (value ?? {}) as Record<string, unknown>;
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[k] !== after[k]) changed.push([`config.${k}`, before[k], after[k]]);
      }
    } else if ((field as unknown as Record<string, unknown>)[key] !== value) {
      changed.push([key, (field as unknown as Record<string, unknown>)[key], value]);
    }
  }
  if (changed.length !== 1) return null;
  const [key, before, after] = changed[0];
  if (Array.isArray(after)) {
    return Array.isArray(before) && before.length === after.length ? `${field.id}:${key}` : null;
  }
  return typeof after === "string" || typeof after === "number" ? `${field.id}:${key}` : null;
}
