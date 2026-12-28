/** A reviewed move of ONE read-only input, not a replacement RED receipt.
 * No location, exception, approval or Git command is supplied by a model. */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isDurableReview, recoveryRunId } from "../automation/report-recovery.js";
import { internalRunId } from "../core/identifiers.js";
import { mayRecheckMove } from "../core/clarification.js";
import type { AutopilotLedger } from "../automation/ledger.js";
import { failureProof } from "../automation/counsel.js";
import { regressionPath, type Contract } from "../automation/quality.js";
import { localGit } from "../security/git-broker.js";
import { stageCTestPins, stageCEntryPins } from "../security/stage-c.js";
import { buildKey, digest, stageCProfile, ticketFor, windowsSnapshot } from "../security/windows-broker.js";
import type { historicalPixel } from "../security/windows-broker.js";
import type { SandboxLimits } from "../security/sandbox.js";
import type { AgentBinding, AgentRegistry } from "./registry.js";
import type { LocalWindowsBuild } from "./windows-tools.js";

export type MoveReview = { generation: number; id: string; scope: string; pin: string };
export type ReferenceProof = {
  attempt: number;
  original: string;
  moved: string;
  target: string;
  targetHash: string;
  review: string;
  history?: NonNullable<ReturnType<typeof historicalPixel>>;
};
export type Change = { attempt: number; original: string; moved: string };
type Scope = {
  ledger: AutopilotLedger;
  agents: Pick<AgentRegistry, "getRun">;
  root: string;
  dataDirectory: string;
  binding: AgentBinding;
  contract: Contract;
  limits: SandboxLimits;
  broker: LocalWindowsBuild;
  observationOnly?: boolean;
  applied: (prior: AgentBinding) => boolean;
  decision: (prior: AgentBinding, id: string, file: string) => string | undefined;
};
export function moveScope(b: AgentBinding, attempt: number) {
  return digest(JSON.stringify([b.projectId, b.orchestraWorkspaceId, b.workflowId, b.taskId, attempt]));
}
const pixel = "tests/stage_c_pixel_layout_contract.cpp";
const one = (s: string, what: string) => s.split(what).length === 2;
const sha = (s: string) => /^[a-f0-9]{40}$/.test(s);

// A plain UTF-8 URL literal only. Every other byte, including all assertions,
// must be identical. The actual destination bytes are separately pinned.
export function movedTarget(before: string, after: string) {
  const from = `new URL('../${pixel}', import.meta.url)`;
  if (!one(before, from) || !one(before, pixel) || before.includes("\0") || before.includes("\ufffd"))
    return;
  const [left, right] = before.split(from) as [string, string];
  if (!after.startsWith(left) || !after.endsWith(right)) return;
  const literal = after.slice(left.length, after.length - right.length);
  const dest = /^new URL\('\.\.\/(tests\/[a-z][a-z0-9_]{1,80}_contract\.cpp)', import\.meta\.url\)$/.exec(
    literal,
  )?.[1];
  if (
    dest &&
    !Object.hasOwn(stageCTestPins, dest) &&
    one(after, dest) &&
    before.replace(pixel, dest) === after
  )
    return dest;
  return;
}

/** A host operator must independently inspect and pin this digest. Neither
 * free-text replies nor a returned candidate can install a review. */
export async function inspectMove(
  s: Scope,
  change: Change,
  review: Omit<MoveReview, "pin">,
  signal: AbortSignal,
) {
  const { ledger, root, binding: b, contract, agents, broker } = s;
  const { projectId: p, orchestraWorkspaceId: o, workflowId: w, taskId: t } = b;
  const { attempt, original, moved } = change;
  const jobNow = ledger.findLaunch(b),
    qc = internalRunId("qc", t, contract.attempt);
  if (
    !isDurableReview(b) ||
    !jobNow ||
    !isDeepStrictEqual(jobNow.contract, contract) ||
    jobNow.runId !== b.runId ||
    jobNow.taskId !== t ||
    jobNow.workspaceId !== b.workspaceId ||
    jobNow.seat !== b.seat ||
    jobNow.projectId !== p ||
    jobNow.orchestraWorkspaceId !== o ||
    jobNow.workflowId !== w ||
    (b.seat === "qc"
      ? jobNow.kind !== "qc" || ![qc, recoveryRunId(qc)].includes(b.runId)
      : jobNow.kind !== "implementation" || b.runId !== internalRunId("impl", t, contract.attempt))
  )
    return;
  const priorId = internalRunId("impl", t, attempt),
    file = regressionPath("node", w, t, attempt);
  const prior = agents.getRun(p, o, w, priorId),
    job = prior && ledger.findLaunch(prior);
  if (
    moveScope(b, attempt) !== review.scope ||
    !broker.stageC ||
    !broker.stageCRefusal ||
    !Number.isSafeInteger(review.generation) ||
    review.generation < 1 ||
    contract.tdd !== "node" ||
    attempt < 1 ||
    attempt >= contract.attempt ||
    b.phase !== "settled" ||
    b.abortRequested ||
    !b.requestId.startsWith("auto:") ||
    !["implementer", "qc"].includes(b.seat) ||
    !prior ||
    prior.phase !== "sealed" ||
    prior.seat !== "implementer" ||
    prior.abortRequested ||
    prior.runId !== priorId ||
    prior.taskId !== t ||
    prior.projectId !== p ||
    prior.orchestraWorkspaceId !== o ||
    prior.workflowId !== w ||
    prior.workspaceId !== b.workspaceId ||
    !prior.requestId.startsWith("auto:") ||
    prior.sessionId !== "durable:" + digest(JSON.stringify([p, o, w, priorId])) ||
    !job ||
    job.kind !== "implementation" ||
    job.contract?.testFile !== file ||
    job.contract.tdd !== "node" ||
    job.contract.version !== contract.version ||
    job.contract.attempt !== attempt ||
    job.seat !== prior.seat ||
    job.runId !== priorId ||
    job.taskId !== t ||
    job.workspaceId !== prior.workspaceId ||
    job.projectId !== p ||
    job.orchestraWorkspaceId !== o ||
    job.workflowId !== w ||
    ledger.qualityReceipt(prior, "coverage") ||
    ledger.qualityReceipt(prior, "red") !== original ||
    !s.applied(prior)
  )
    return;
  const evidence = ledger.evidence(prior),
    prepared = ledger.preparedTransition(prior),
    action = prepared?.action;
  if (
    !evidence ||
    evidence.kind !== "implementation" ||
    evidence.sessionId !== prior.sessionId ||
    !evidence.ref ||
    prior.evidenceRef !== evidence.ref ||
    prepared?.kind !== "implementation" ||
    prepared.details !== evidence.text ||
    action?.type !== "implementation_finished" ||
    action.taskId !== t ||
    action.testsPassed !== false ||
    !sha(action.headSha) ||
    ledger.qualityReceipt(prior, "rework-failure-v1") !==
      failureProof(prior, attempt, action, prepared.details)
  )
    return;
  const verification = JSON.parse(ledger.qualityReceipt(prior, "verification") ?? "null");
  if (
    verification?.suite !== true ||
    verification.red !== false ||
    verification.green !== false ||
    verification.passed !== false
  )
    return;
  const decision = s.decision(prior, review.id, file);
  if (!decision) return;
  const current = await windowsSnapshot(
    root,
    { ...b, generation: review.generation },
    s.limits,
    signal,
    stageCProfile,
  );
  if (b.seat === "qc" && jobNow.headSha !== current.sha) return;
  const git = async (...args: string[]) => {
    const result = await localGit(root, args, signal);
    if (result.exitCode || result.truncated || result.stderr || result.stdout.includes("\ufffd"))
      throw Error("Cannot verify historical regression input");
    return result.stdout;
  };
  const fixed = action.headSha;
  await git("merge-base", "--is-ancestor", fixed, current.sha);
  const rejected = (await git("show", "-s", "--format=%P", fixed)).trim();
  if (!sha(rejected)) return;
  const baseline = (await git("show", "-s", "--format=%P", rejected)).trim();
  if (!sha(baseline) || (await git("ls-tree", baseline, "--", file))) return;
  const key = buildKey(current, current.repository, rejected, stageCProfile);
  const refused = broker.stageCRefusal(join(s.dataDirectory, "windows-builds"), key, priorId, root);
  if (refused?.length !== 1 || refused[0] !== pixel) return;
  async function blob(rev: string, name: string) {
    const row = await git("ls-tree", rev, "--", name);
    if (!row.startsWith("100644 blob ") || !row.endsWith("\t" + name + "\n"))
      throw Error("Missing regular regression input");
    return git("cat-file", "blob", rev + ":" + name);
  }
  const before = await blob(rejected, file),
    after = await blob(fixed, file),
    target = movedTarget(before, after);
  if (
    !target ||
    digest(before) !== original ||
    digest(after) !== moved ||
    (await blob(current.sha, file)) !== after ||
    (await git("ls-tree", rejected, "--", target))
  )
    return;
  for (const [name, pin] of Object.entries({ ...stageCTestPins, ...stageCEntryPins })) {
    if (digest(await blob(fixed, name)) !== pin || digest(await blob(current.sha, name)) !== pin) return;
  }
  const body = await blob(fixed, target);
  if (!body || (await blob(current.sha, target)) !== body) return;
  // The denied pixel extension's function body and non-zero guard must
  // survive verbatim in the new target. No inference from test names.
  const old = await blob(rejected, pixel),
    restored = await blob(fixed, pixel);
  if ((await blob(baseline, pixel)) !== restored) return;
  const fn = /^static bool ([a-zA-Z_]\w*Contract)\(\) \{\n[\s\S]+?^\}$/m.exec(old);
  if (!fn || !one(body, fn[0]) || restored.includes(fn[1]!)) return;
  const guard = old
    .split("\n")
    .find((line) => line.startsWith(`  if (!${fn[1]}()) return `) && /return [1-9]\d*;$/.test(line));
  if (!guard || !one(body, guard) || restored.includes(guard)) return;
  const pin = digest(
    JSON.stringify([
      "stage-c-reference-v1",
      ticketFor(key),
      priorId,
      prior.requestId,
      prior.sessionId,
      prior.workspaceId,
      prior.evidenceRef,
      digest(JSON.stringify(job)),
      ledger.qualityReceipt(prior, "rework-failure-v1"),
      ledger.qualityReceipt(prior, "verification"),
      contract.version,
      attempt,
      baseline,
      fixed,
      file,
      original,
      moved,
      target,
      digest(body),
      review.id,
      decision,
    ]),
  );
  return {
    pin,
    target,
    targetHash: digest(body),
    current,
    decision,
    baseline,
    fixed,
    rejected,
    attempt,
    original,
    moved,
  };
}

export async function reviewedMove(
  s: Scope,
  change: Change,
  signal: AbortSignal,
): Promise<ReferenceProof | undefined> {
  const review = s.broker.stageCReview;
  if (!review) return;
  const proof = await inspectMove(s, change, review, signal);
  if (
    !proof ||
    !mayRecheckMove(
      !!proof.decision,
      proof.pin === review.pin,
      proof.attempt === change.attempt,
      proof.original === change.original,
      proof.moved === change.moved,
      proof.original !== proof.moved,
    )
  )
    return;
  const producer = internalRunId("impl", s.binding.taskId, s.contract.attempt);
  const history =
    s.observationOnly &&
    s.binding.seat === "implementer" &&
    s.binding.runId === producer &&
    s.broker.stageCHistory?.(join(s.dataDirectory, "windows-builds"), proof.current, producer);
  return {
    ...change,
    target: proof.target,
    targetHash: proof.targetHash,
    review: proof.pin,
    ...(history ? { history } : {}),
  };
}
