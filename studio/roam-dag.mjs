// A tab may propose future steps. Only Studio computes the diff, admits the
// change under its scheduling lock, and resumes an already active workflow.
import { publicText } from "../dist/automation/public-evidence.js";

// Do not accept a ticket minted by another Studio surface, even on the same
// workflow. This index contains no private plan text or executable action.
const reviews = new WeakMap();
const version = (n) => Number.isSafeInteger(n) && n >= 0;
const id = (s) => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);
const ids = (xs) => Array.isArray(xs) && xs.length <= 32 &&
  xs.every(id) && new Set(xs).size === xs.length;
const shape = (o, keys) => o && typeof o === "object" && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const visible = (s, max) => typeof s === "string" && !s.includes("[withheld]") && publicText(s, max) === s;
const field = (s, max) => visible(s, max) && !!s.trim();
const edges = (e) => id(e.id) && ids(e.after);

function revision(c) {
  return shape(c, ["reason", "add", "remove", "rewire"]) && field(c.reason, 750) &&
    ids(c.remove) && Array.isArray(c.rewire) && Array.isArray(c.add) &&
    c.add.length + c.remove.length + c.rewire.length <= 32 &&
    c.rewire.every((e) => shape(e, ["id", "after"]) && edges(e)) &&
    c.add.every((s) =>
      shape(s, ["id", "after", "title", "requirements", "constraints", "nonGoals", "criteria"]) &&
      edges(s) && field(s.title, 150) && field(s.requirements, 750) &&
      field(s.constraints, 350) && field(s.nonGoals, 350) &&
      Array.isArray(s.criteria) && s.criteria.length >= 2 && s.criteria.length <= 6 &&
      s.criteria.every((x) => field(x, 350)));
}

function reviewed(spec) {
  const { id, title, description = "", acceptanceCriteria: criteria = [], dependsOn } = spec;
  if (!field(title, 200) || !visible(description, 4000) || !criteria.every((c) => field(c, 500)))
    throw Error("Review the full step in Studio.");
  return { id, title, description, criteria, after: dependsOn.map((d) => d.taskId) };
}

export async function dagOperation(engine, op, input) {
  const extra = op === "dag.info" ? [] : op === "dag.preview" ? ["change"] : ["ticket"];
  if (!["dag.info", "dag.preview", "dag.apply"].includes(op) ||
      !shape(input, ["project", "workflowId", "revision", "generation", ...extra]) ||
      !id(input.project) || !id(input.workflowId) ||
      !version(input.revision) || !version(input.generation))
    throw Error("Invalid DAG request.");
  const { project, workflowId, revision: expected, generation } = input;
  const scope = { project, workflowId, revision: expected, generation };
  const key = JSON.stringify(scope);
  if (op === "dag.info") {
    const info = await engine.execute("dag.info", scope);
    if (info.revision !== expected || info.generation !== generation)
      throw Error("Plan or scheduling changed. Review again.");
    return {
      remaining: info.remaining,
      barrier: !!info.barrier,
      retired: info.retired,
      tasks: info.tasks.map(({ id, title, after, blocked }) =>
        ({ id, title: publicText(title, 200), after, locked: !!blocked })),
    };
  }

  const tickets = reviews.get(engine) ?? new Map();
  if (op === "dag.preview") {
    if (!revision(input.change)) throw Error("Invalid or sensitive DAG edit.");
    reviews.set(engine, tickets);
    const result = await engine.execute("dag.preview", {
      ...scope, change: { kind: "revise", ...input.change },
    });
    const { change, enabled, ticket } = result;
    if (result.revision !== expected || result.generation !== generation ||
        change.revision !== expected + 1 || typeof enabled !== "boolean")
      throw Error("Review the current DAG again.");
    const review = {
      ticket, enabled, revision: change.revision, reason: change.reason,
      before: change.before.map(reviewed), after: change.after.map(reviewed),
    };
    if (tickets.size >= 100) tickets.delete(tickets.keys().next().value);
    tickets.set(ticket, key);
    return review;
  }

  // Consume before the first await. The host also checks its own ticket's
  // expiration, scope and admission revision before touching the ledger.
  const { ticket } = input;
  if (typeof ticket !== "string" || tickets.get(ticket) !== key)
    throw Error("Review the current DAG before applying.");
  tickets.delete(ticket);
  const result = await engine.execute("dag.apply", { ...scope, ticket });
  if (result.revision !== expected + 1 || typeof result.enabled !== "boolean")
    throw Error("Check the DAG before retrying.");
  return { revision: result.revision, enabled: result.enabled };
}
