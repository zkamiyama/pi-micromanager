import type { Check } from "./quality.js";

// Keep the public projection separate from raw activity, prompt, tool and
// private diagnostic storage. Omit the entire field on a sensitive marker.
export function publicText(value: unknown, size = 240) {
  if (
    typeof value !== "string" ||
    /(?:[\u0000-\u0008\u000b-\u001f]|password|passwd|secret|bearer|token|credential|api[_ -]?key|private[ _-]?(key|diagnostic)|authorization|\.env\b|auth\.json|github_pat_|gh[pousr]_|sk-[\w-]{8}|[\w+/=-]{32,}|[\w.+-]+@[\w.-]+\.)/i.test(
      value,
    )
  )
    return "[withheld]";
  return value.slice(0, size);
}
export const publicChecks = (items: readonly Check[] | undefined) =>
  (items ?? []).map((c) => ({
    id: c.id,
    verdict: c.verdict,
    file: publicText(c.file),
    line: c.line,
    evidence: publicText(c.evidence),
  }));
