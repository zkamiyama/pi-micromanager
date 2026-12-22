// Project memory is read on demand. Studio owns retrieval, revision checks, note validation and deletion.
import { digest } from "../dist/automation/quality.js";

const scope = (s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,38}$/.test(s) &&
  !["constructor", "prototype", "new"].includes(s);
const hash = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const id = (s) => typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const text = (s, max) => typeof s === "string" && s.length <= max && s.trim() && !s.includes("\0");
const fields = (i, ...names) => Object.keys(i).every((k) => names.includes(k));

const hint = ({ text, updatedAt, pinned }) => ({ text, updatedAt, pinned });
function notes({ search, revision, items, suggestions }) {
  return {
    search, revision,
    items: items.map(({ id, source, ...note }) => ({ id, source, ...hint(note) })),
    suggestions: suggestions.map(({ runId, text, source }) => ({ runId, text, source })),
  };
}

const match = ({ project, workflowId, taskId, runId, headSha, attempt, kind, outcome, summary }) =>
  ({ project, workflowId, taskId, runId, headSha, attempt, kind, outcome, summary });

// Match Studio's public evidence excerpt exactly. If its contract changes, require a new review.
async function search(engine, { query, project }) {
  // project selects the intended *recipient*. Search all mounted projects just as plan() does.
  const overview = await engine.execute("overview", { activity: {} });
  const profile = project ? overview.profiles[project] : overview.defaultProfile;
  if ((project && !overview.projects.some((row) => row.id === project)) || !hash(profile?.routing))
    throw Error("Project unavailable");
  const result = await engine.execute("evidence.search", { query });
  const excerpt = result.excerpt.map((row) => ({
    ...match(row),
    checks: row.checks?.map(({ id, verdict, file, line, evidence }) => ({ id, verdict, file, line, evidence })),
    failures: row.failures,
    counterexample: row.counterexample,
  }));
  if (digest(JSON.stringify(excerpt)) !== result.evidenceDigest) throw Error("Evidence changed");
  return {
    routing: profile.routing,
    evidenceDigest: result.evidenceDigest,
    rows: result.rows.map(match),
    more: result.more,
    excerpt,
  };
}

const visible = new Set([
  "Project unavailable", "Memory changed. Reload and review the current notes.",
  "Up to 128 notes per project", "Up to four pinned notes", "Note already saved",
  "Use 1–360 characters without sensitive data", "Review the current QC candidates",
]);

export async function knowledgeOperation(engine, op, input) {
  try {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw Error();
    const { project, query, revision } = input;
    if (op === "knowledge.search" && (project === "" || scope(project)) &&
        fields(input, "project", "query") && text(query, 120))
      return await search(engine, input);
    if (!scope(project)) throw Error();
    if (op === "knowledge.list" && fields(input, "project"))
      return notes(await engine.execute("memory.list", { project }));
    if (!hash(revision)) throw Error();
    if (op === "knowledge.preview" && fields(input, "project", "revision", "text") && text(input.text, 3000)) {
      const { search, hints, memoryDigest } = await engine.execute("memory.preview", { ...input, bind: true });
      const recalled = hints.map(hint);
      if (digest(JSON.stringify(recalled)) !== memoryDigest) throw Error();
      return { search, hints: recalled, memoryDigest };
    }
    if (op === "knowledge.forget" && fields(input, "project", "revision", "id") && id(input.id))
      return notes(await engine.execute("memory.forget", input));
    if (op === "knowledge.save" && fields(input, "project", "revision", "text", "pinned", "id", "runId") &&
        text(input.text, 360) && typeof input.pinned === "boolean" &&
        (input.id === undefined || id(input.id)) &&
        (input.runId === undefined || (input.id === undefined && hash(input.runId))))
      return notes(await engine.execute("memory.save", input));
    throw Error();
  } catch (error) {
    const message = visible.has(error?.message) ? error.message : "Check the current notes or search again.";
    throw Object.assign(Error(message), { publicMessage: true });
  }
}
