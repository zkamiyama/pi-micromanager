// Only the private owner socket gets these operations. Pi binds the opaque
// channel to the signed-in person and origin. Studio rechecks the launch.
import { decision } from "../dist/automation/workflow-archive.js";
const hash = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const projectId = s => typeof s === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(s);

async function destination(goals, project, workflowId) {
  const requestId = workflowId.slice(4, -2);
  const launch = await goals.invoke("goal.status", { requestId });
  if (launch.phase !== "complete" || !launch.results.some(r =>
    r.project === project && r.workflowId === workflowId && (r.started || r.existing)))
    throw Error("Cannot verify original launch");
}

export async function archiveOperation(engine, goals, home, op, input) {
  if (op === "archive.save") {
    const { project, ...fields } = input;
    if (!projectId(project)) throw Error("Invalid project");
    const i = decision(fields);
    const { workflowId } = i;
    await destination(goals, project, workflowId);
    const frame = await home.invoke("home.cards", { project, workflowId });
    const [card] = frame.cards;
    if (frame.revision !== i.revision || frame.generation !== i.generation || frame.enabled ||
        frame.truncated || frame.running || frame.cards.length !== 1 || card.id !== i.id ||
        card.options.length || frame.complete !== (i.disposition === "completed") ||
        card.kind !== (frame.complete ? "complete" : "exhausted")) throw Error("Review the latest report");
    return engine.archive({ project, ...i });
  }
  const { channel, cursor } = input;
  if (op !== "archive.page" || Object.keys(input).length !== 2 || !hash(channel) ||
      !(cursor === null || (cursor && Object.keys(cursor).length === 2 && projectId(cursor.project) &&
        Number.isSafeInteger(cursor.before) && cursor.before >= 0))) throw Error("Invalid archive cursor");
  // Project-major order keeps each read bounded and independent of the
  // dashboard's 100 recent workflows and response-size limit.
  const projects = engine.diagnosticProjects().sort();
  const start = cursor ? projects.indexOf(cursor.project) : 0;
  if (start < 0) throw Error("Project list changed");
  for (let n = start; n < projects.length; n++) {
    const project = projects[n];
    const page = await engine.activityHost(project).request("auto.report.archives", {
      channel, before: n === start && cursor ? cursor.before : 0,
    });
    const entries = page.entries.map(row => ({ project, ...row }));
    for (const row of entries) await destination(goals, project, row.workflowId);
    const next = page.next !== null ? { project, before: page.next } :
      projects[n+1] ? { project: projects[n+1], before: 0 } : null;
    if (entries.length || n - start === 7) return { entries, next };
  }
  return { entries: [], next: null };
}
