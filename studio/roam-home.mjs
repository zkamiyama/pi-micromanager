// Read the same delivered Home questions as Studio. The chat and Inbox are
// views of this queue, not independent owners of permissions or responses.
import { publicText } from "../dist/automation/public-evidence.js";
import { digest } from "../dist/automation/quality.js";
import { mayAnswer, mayComplete } from "../dist/core/report-routing.js";
import { boundedInput, reviewOwnerReply } from "../dist/security/clarification.js";

const id = (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(v);
const hash = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const uuid = (v) => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const commit = (v) => typeof v === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v);
const version = (n) => Number.isSafeInteger(n) && n >= 0;
const exact = (i, keys) => Object.keys(i).length === keys.length && keys.every((k) => Object.hasOwn(i, k));
const scope = ["project", "workflowId"];
const diagnosis = ["accept_pass", "rework", "close_failed"];
const retry = ["continue", "reset-qc", "reset-all", "rethink"];
const kinds = new Set(["permission", "clarification", "intervention", "recovery", "paused", "review", "compare", "complete", "exhausted"]);

function valid(op, i) {
  if (!id(i.project) || !id(i.workflowId)) return false;
  if (op === "home.cards") return exact(i, scope);
  if (!hash(i.id) || !version(i.revision) || !version(i.generation)) return false;
  const keys = [...scope, "id", "revision", "generation"];
  if (op === "home.ask" || op === "home.advice") {
    if (!uuid(i.requestId)) return false;
    if (op === "home.ask") keys.push("text", "discussion");
    return exact(i, [...keys, "requestId"]);
  }
  if (i.choice === "clarify") keys.push("answer");
  return op === "home.reply" && exact(i, [...keys, "choice"]) &&
    ["approved", "rejected", "clarify", "resume", "retire-check", ...diagnosis, ...retry].includes(i.choice);
}

// Home rotates the admission ID on every revision, including an unrelated
// step finishing. A draft follows only the same underlying owner question.
function keyOf(flow, p) {
  const identity = p.approval?.id ?? p.inputId ?? p.amendment ?? p.report?.runId ?? p.runId ?? p.id;
  return digest(JSON.stringify([flow.project, flow.id, p.kind, p.taskId, identity, p.runId, p.question]));
}

// The graph and Home use the same delivered report. A pause or a full QC
// counter cannot prove completion. A parked run is still unsealed, even if
// the graph counts no active workers.
export function verifiedCompletion(flow, data) {
  const posts = data.home?.posts;
  if (posts?.length !== 1 || data.home.reconciling || data.starting || data.settling ||
      !version(flow.revision) || !version(flow.generation)) return false;
  const [p] = posts;
  if (p.kind !== "complete" || !hash(p.id) || p.revision !== flow.revision ||
      p.generation !== flow.generation || p.taskId || !Array.isArray(p.results)) return false;
  const selected = flow.steps.filter((s) => s.qcEligible !== false);
  const verified = selected.filter((s) => ["passed", "integrated"].includes(s.status) &&
    s.qc?.verdict === "pass" && id(s.qc.runId) && p.results.some((r) =>
      r?.taskId === s.id && r.runId === s.qc.runId && r.headSha === s.qc.headSha && commit(r.headSha)));
  return mayComplete(selected.length, verified.length, flow.scheduling === "paused",
    selected.length !== p.results.length || flow.approvals.length > 0 ||
    flow.steps.some((s) => s.active || s.qcEligible === false && s.status !== "done") ||
    (data.runs ?? []).some((r) => r.phase !== "sealed"));
}

// A long identifier is not a public Git reference just because it looks
// like one. For a single paused retry only, re-render the complete terms
// with grouped Git digits and path breadcrumbs after checking the exact
// commit and tree. Screen the whole result again, without clipping.
function retryTerms(engine, data, flow, p, spec) {
  const task = data.workflow.tasks[p.taskId], title = data.workflow.definition.title;
  if (!engine.reviewSources || flow.scheduling !== "paused" || data.settling || data.archive ||
      data.home.posts.length !== 1 || p.kind !== "intervention" || p.amendment || p.approach ||
      !p.options.some(o => o.id === "continue") || !p.options.every(o => retry.includes(o.id)) ||
      !task?.cascade || task.status !== "needs_human" || task.attempts < task.cascade.limit ||
      !spec?.description || spec.description.length > 4000 || title.length > 500 ||
      p.title !== spec.title || p.requirements !== publicText(spec.description) ||
      p.requirements !== "[withheld]" || flow.approvals.length ||
      JSON.stringify(p.criteria) !== JSON.stringify((spec.acceptanceCriteria ?? []).map(c => publicText(c)))) return;
  const ids = new Set(), paths = new Set();
  const render = value => value
    .replace(/(?<![\w+/=-])[a-f0-9]{40}(?![\w+/=-])/g, sha => {
      ids.add(sha);
      return "Git HEAD [" + sha.match(/.{8}/g).join(" ") + "]";
    })
    .replace(/(?<![\w.+/=-])(?:[\w-]+\/)+[\w-]+\.\w{1,10}(?![\w.+/=-])/g, path => {
      if (path.split(".")[0].length < 32) return path;
      paths.add(path);
      return path.replaceAll("/", " / ");
    });
  const name = render(title), description = render(spec.description);
  if (ids.size !== 1 || publicText(name, 500) !== name || publicText(description, 4000) !== description ||
      name.includes("[withheld]") || description.includes("[withheld]")) return;
  try {
    if (engine.reviewSources(flow.project, flow.id, [...ids][0], [...paths]) === true)
      return { name, description };
  } catch { /* Unavailable source authority keeps the card informational. */ }
}

async function projectCard(engine, flow, questions, p, spec, terms) {
  const { project, revision, generation } = flow;
  const { kind, taskId } = p;
  const step = flow.steps.find((s) => s.id === taskId);
  // This isolated decision discloses the full stop target, not a request
  // to edit, start or grant another attempt against a concealed goal.
  const check = p.interruption;
  const shutdown = kind === "recovery" && flow.scheduling === "paused" && step?.status === "running" &&
    !step.active && !flow.approvals.length && check && check.taskId === taskId && check.runId === p.runId && id(p.runId) &&
    hash(check.ticket) && hash(check.proof) && hash(check.job) && commit(p.headSha) &&
    check.sha === p.headSha && version(check.generation) && check.generation < generation &&
    p.options.length === 1 && p.options[0].id === "retire-check";
  // A bounded text reply addresses the displayed question, never a permission.
  let readable = shutdown || kind === "clarification" || !!terms ||
    (!flow.title.includes("[withheld]") && !step?.description?.includes("[withheld]"));
  const show = (value, size) => {
    const result = publicText(value, size);
    if (result !== value || result.includes("[withheld]")) readable = false;
    return result;
  };
  const card = {
    id: p.id, key: keyOf(flow, p), kind, options: [],
    ...(taskId && { taskId, title: show(p.title, 200) }),
    question: show(p.question, 700), advice: show(p.advice, 2400),
    ...(p.status && { status: show(p.status, 500) }),
    ...(p.report && { report: show(p.report.summary, 750) }),
    ...(version(p.blockedCount) && { blockedCount: p.blockedCount }),
    ...(p.requirements && { requirements: show(terms?.description ?? p.requirements, 4000) }),
    ...(p.criteria && { criteria: p.criteria.map((s) => show(s, 500)) }),
  };
  if (p.approach) card.requirements = [show(p.approach, 500), card.requirements].filter(Boolean).join("\n");
  let allowed = shutdown ? ["retire-check"] : [];
  if (kind === "permission") {
    // Require the exact same fully disclosed target and subject as the DAG.
    const approval = flow.approvals.find((a) => a.token && questions.get(a.token)?.question === p.id);
    if (approval && spec && spec.description === p.requirements &&
        JSON.stringify(spec.acceptanceCriteria ?? []) === JSON.stringify(p.criteria ?? [])) {
      const { action, target, runId, headSha, rework } = approval;
      if (id(runId) && ((action === "git.commit" && headSha === "pre-commit") ||
          (action === "git.integrate" && commit(headSha)))) {
        card.approval = { action, target, runId, ...(commit(headSha) && { headSha }), ...(rework && { rework }) };
        allowed = ["approved", "rejected"];
      }
    }
  } else if (kind === "clarification" && step?.status === "waiting" && p.inputId && p.runId) {
    allowed = ["clarify"];
  } else if (kind === "intervention" && p.amendment && p.report && readable) {
    // Home's short excerpt alone cannot justify releasing a held step.
    // Reuse the node review's sealed-run check and full synthesis.
    let review;
    try { review = await engine.node("node.info", { project, workflowId: flow.id, taskId, revision, generation }); }
    catch { return card; }
    const a = review.amendment;
    if (a?.id === p.amendment && a.summary && publicText(a.summary, 750) === p.report.summary) {
      card.requirements = show(a.instruction, 4000);
      card.report = show(a.summary, 2000);
      allowed = diagnosis.filter((choice) => review.actions.includes(choice));
    }
  } else if (kind === "intervention" && !p.amendment && flow.scheduling === "paused" && step?.status === "needs_human") {
    // A cascade report can contain only an excerpt of the task. Preserve
    // constraints and exclusions when authorizing another paid attempt.
    card.requirements = show(terms?.description ?? spec.description ?? "", 4000);
    card.criteria = (spec.acceptanceCriteria ?? []).map((c) => show(c, 500));
    allowed = retry;
  } else if (kind === "exhausted") {
    if (step?.status !== "exhausted" || flow.canResume || flow.scheduling !== "paused") throw Error("Stale exhaustion");
    // This is informational. Never turn it into a permission or a retry.
  } else if (kind === "complete") {
    if (!flow.complete) throw Error("Home changed");
    const message = p.brief?.message;
    if (typeof message === "string" && message.trim() && message === publicText(message, 700) &&
        !message.includes("[withheld]")) card.summary = message;
    card.results = p.results
      .map(({ taskId, headSha, summary }) => ({ taskId, headSha, summary: publicText(summary) }));
  }
  if (flow.canResume && ["paused", "recovery", "intervention"].includes(kind)) allowed = [...allowed, "resume"];
  const options = p.options.filter((o) => allowed.includes(o.id))
    .map(({ id, label }) => ({ id, label: show(label, 200) }));
  if (readable) {
    card.options = options;
    if (typeof p.planner === "string" && p.planner.trim() && !p.planner.includes("[withheld]") &&
        publicText(p.planner, 240) === p.planner) card.planner = p.planner;
  }
  return card;
}

// A Home turn may outlast the socket. Only the explicit owner submission
// starts a turn. A late poll cannot launch, repeat or decide anything.
function discussions(engine) {
  const jobs = new Map();
  const pending = new Set();
  const unavailable = { status: "unavailable" };
  const stale = { status: "stale" };
  function invoke(op, i, card) {
    if (!card?.planner) return stale;
    const { project, workflowId, revision, generation, id, requestId } = i;
    const route = digest(JSON.stringify([project, workflowId, revision, generation, id, card.planner]));
    for (const [key, job] of jobs)
      if (job.finished && Date.now() - job.finished > 15 * 60 * 1000) jobs.delete(key);
    const previous = jobs.get(requestId);
    if (previous && previous.route !== route) return stale;
    if (op === "home.advice") return previous?.result ?? unavailable;
    let text, discussion;
    try {
      text = boundedInput(i.text, 1000);
      if (!Array.isArray(i.discussion) || i.discussion.length > 4) return { status: "withheld" };
      discussion = i.discussion.map((line) => boundedInput(line, 1000));
    } catch { return { status: "withheld" }; }
    const signature = digest(JSON.stringify([text, discussion]));
    if (previous) return previous.signature === signature ? previous.result : stale;
    if (jobs.size >= 128 || pending.size >= 6 ||
        [...jobs.values()].some((j) => j.route === route && !j.finished)) return unavailable;

    const job = { route, signature, result: { status: "pending" } };
    jobs.set(requestId, job);
    const work = Promise.resolve().then(() =>
      engine.execute("home.ask", { project, workflowId, id, text, discussion }),
    ).then(({ message, recommend }) => {
      if (typeof message !== "string" || !message.trim() || publicText(message, 700) !== message ||
          message.includes("[withheld]")) job.result = { status: "withheld" };
      else job.result = { status: "answered", message,
        recommend: card.options.some((o) => o.id === recommend) ? recommend : "none" };
    }).catch(() => { job.result = unavailable; }).finally(() => {
      job.finished = Date.now();
      pending.delete(work);
    });
    pending.add(work);
    return job.result;
  }
  return { invoke, drain: () => Promise.allSettled(pending) };
}

export function homeOperations(engine, instance, notify, projectFlow) {
  const advice = discussions(engine);
  // Coalesce simultaneous reads from multiple conversations. No previous
  // overview is cached for a later decision. Do not load session histories.
  let reading;
  async function cards({ project, workflowId }) {
    reading ??= Promise.resolve(engine.execute("overview", { activity: {} })).finally(() => { reading = undefined; });
    const { projects } = await reading;
    const data = projects.find((p) => p.id === project)?.tasks.find((t) => t.workflow.definition.id === workflowId);
    if (!data?.home || data.home.reconciling || data.starting || typeof data.enabled !== "boolean" || !version(data.generation) ||
        !version(data.workflow.revision)) throw Error("Home is unavailable");
    const questions = new Map();
    const flow = projectFlow(instance, project, data, true, questions);
    const { title, revision, generation, steps } = flow;
    const result = {
      project, workflowId, revision, generation, title,
      ...(data.home.coding && {notifyChat:data.home.coding.notify===1}),
      enabled: data.enabled, complete: false,
      ...(["siblings","yolo"].includes(data.localControl) && { localControl: data.localControl }),
      total: steps.filter((s) => s.qcEligible !== false).length,
      passed: steps.filter((s) => s.qc?.verdict === "pass").length,
      running: steps.reduce((n, s) => n + s.active, 0),
      cards: [], truncated: false,
    };
    let bytes = 0;
    for (const p of data.home.posts) {
      if (p.revision !== revision || p.generation !== generation || !hash(p.id) || !kinds.has(p.kind) ||
          (p.taskId && !steps.some((s) => s.id === p.taskId))) throw Error("Home changed");
      const spec = data.workflow.tasks[p.taskId]?.spec;
      const terms = retryTerms(engine, data, flow, p, spec);
      if (terms) result.title = terms.name;
      const card = await projectCard(engine, flow, questions, p, spec, terms);
      if(data.home.coding)delete card.planner;
      bytes += Buffer.byteLength(JSON.stringify(card));
      if (bytes > 192 * 1024 || result.cards.length >= 32) {
        result.truncated = true;
        break;
      }
      result.cards.push(card);
      // Only the host's verified report is a completion. Paused scheduling
      // and counts of completed tasks alone do not establish a result.
      if (card.kind === "complete") result.complete = true;
    }
    return result;
  }
  async function invoke(op, input) {
    if (!valid(op, input)) throw Error("Invalid Home request");
    if (op === "home.cards") return cards(input);
    const { project, workflowId, id, choice } = input;
    let answer;
    if (choice === "clarify") {
      const result = reviewOwnerReply(input.answer);
      if (!result.ok) return { status: "withheld", reason: result.reason };
      answer = result.answer;
    }
    const frame = await cards(input);
    const card = frame.cards.find((c) => c.id === id);
    if (op === "home.ask" || op === "home.advice") {
      if (frame.revision !== input.revision || frame.generation !== input.generation) return { status: "stale" };
      return advice.invoke(op, input, card);
    }
    if (!mayAnswer(frame, input, frame.project === project && frame.workflowId === workflowId,
      !!card, !!card?.options.length, !!card?.options.some((o) => o.id === choice))) return { status: "stale" };
    // The host rechecks the current post inside its serialized, durable
    // answer path. Never infer acceptance if that receipt was lost.
    try {
      const receipt = await engine.execute("home.decide", { project, workflowId, id, choice, ...(answer && { answer }) });
      if (receipt?.recorded === true && receipt.choice === choice) {
        notify();
        return { status: "accepted" };
      }
    } catch { /* No retry or optimistic approval. */ }
    return { status: "unconfirmed" };
  }
  return { invoke, drain: advice.drain };
}
