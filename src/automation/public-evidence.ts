import type { Check } from "./quality.js";

// An sk- key starts at a prefix, not inside a word like task-scheduler.
// Keep punctuation, underscores, digits and non-ASCII text as possible delimiters.
const privateMarker = /[\u0000-\u0008\u000b-\u001f]|password|passwd|bearer|credential|api[_ -]?key|private[ _-]?(?:key|diagnostic)|authorization|\.env\b|auth\.json|github_pat_|gh[pousr]_|(?<![a-z])sk-[\w-]{8}|[\w+/=-]{32,}|[\w.+-]+@[\w.-]+\./i;

function sensitiveLabel(value: string) {
  for (const { index, 0: label } of value.matchAll(/token|secret/gi)) {
    // Only allow a plain word continuation (tokenizer, secretary). Keep
    // identifier components, bare/plural labels and assignments private.
    if (/\w/.test(value.charAt(index - 1)) || !/^[A-Z]?[a-z]+$/.test(label)) return true;
    const rest = value.slice(index + label.length);
    if (!/^[a-z]{2,}\b/.test(rest) || /^(?:key|value|id)s?\b|^[a-z]+["'`]?\s*[:=]/.test(rest))
      return true;
  }
  return false;
}

// Keep the public projection separate from raw activity, prompt, tool and
// private diagnostic storage. Screen the entire field before clipping it.
export function publicText(value: unknown, size = 240) {
  if (typeof value !== "string" || privateMarker.test(value) || sensitiveLabel(value))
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
