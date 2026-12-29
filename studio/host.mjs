import { managedBranch } from "../dist/core/identifiers.js";
import { attemptSettings } from "./node-attempt.mjs";
import { searchProject } from "./evidence.mjs";
import { qualityHistory } from "./quality-history.mjs";
import { participantRecords } from "./roam-participants.mjs";
import { executionUsage } from "./usage-summary.mjs";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { permitWrite } from "../application/repository.mjs";
import { realpathSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve, basename } from "node:path";
import { openControlPlane } from "../dist/host/secure-control.js";
import { privateStateRoot } from "../dist/security/state-owner.js";
import { guardedHostExecution } from "../dist/security/host-execution.js";
import { parseProductionPolicy, isWithin } from "../dist/security/policy.js";
import { assertWorkspaceBoundary } from "../dist/security/workspace-boundary.js";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { isDurableSession } from "../dist/runtime/durable-runner.js";
import { managedWorkspaceId } from "../dist/automation/workspace-discovery.js";
import { git, gitValue } from "../dist/automation/git.js";
import { AutopilotLedger, automationScope } from "../dist/automation/ledger.js";

const digest = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
function execute({
  file,
  args,
  cwd,
  env,
  signal,
  unsetEnv = [],
  timeoutMs = 30000,
}) {
  const vars = { ...process.env, ...env };
  for (const key of unsetEnv) delete vars[key];
  return new Promise((done, fail) => {
    const child = execFile(
      file,
      args,
      {
        cwd,
        env: vars,
        timeout: timeoutMs,
        maxBuffer: 4194304,
        killSignal: "SIGKILL",
      },
      (err, stdout, stderr) => {
        signal.removeEventListener("abort", stop);
        if (err && typeof err.code !== "number") return fail(err);
        done({
          exitCode: err?.code ?? 0,
          signal: null,
          stdout,
          stderr,
          stdoutTruncated: false,
          stderrTruncated: false,
        });
      },
    );
    function stop() {
      child.kill("SIGKILL");
    }
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}
export async function localHost(
  { project, state, repository, studioPlans, reporting, pool, modelRecovery, localWindowsBuild, requireVerificationLanes, ...settings },
  notify,
  record,
) {
  const root = realpathSync(project),
    packageRoot = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
  const id = digest(root),
    dataDirectory = resolve(state);
  const productionSecurity = {
    ...settings,
    mode: "local-owner",
    projectRoots: [root],
  };
  const policy = parseProductionPolicy(productionSecurity);
  if (
    isWithin(root, dataDirectory) ||
    isWithin(dataDirectory, root) ||
    isWithin(packageRoot, dataDirectory) ||
    isWithin(root, packageRoot)
  )
    throw Error("Keep the project, state and Studio installation separate");
  const controller = new AbortController(),
    signal = controller.signal;
  async function observed(input) {
    const start = Date.now();
    const category = basename(input.file) === "git" ? "git" : "process";
    try {
      if (repository && category === "git" && input.args?.[0] === "-C") {
        const [, path, cmd, action] = input.args;
        if (path.startsWith(prefix)) verifyTree(path);
        else {
          repository.check(path);
          if (cmd === "worktree" && action === "add") {
            const dest = input.args.at(-2);
            if (
              !dest.startsWith(prefix) ||
              repository.target(dest.slice(prefix.length).split("/")[0])
                .root !== path
            )
              throw Error("Mismatched worktree destination");
          }
          if (path !== root)
            input = {
              ...input,
              args: ["-c", "safe.directory=" + path, ...input.args],
            };
        }
      }
      const result = await execute(input);
      if (result.exitCode || Date.now() - start > 1000)
        record?.("process.exit", {
          category,
          exit: result.exitCode,
          ms: Date.now() - start,
        });
      return result;
    } catch (error) {
      record?.("host.error", { category, error, ms: Date.now() - start });
      throw error;
    }
  }
  const host = {
    packageRoot,
    dataDirectory,
    lifetimeSignal: signal,
    settings: { productionSecurity },
    logger: {
      info: console.info,
      warn(message, ...args) {
        record?.("host.warn", {
          error: new Error(message),
          workflowId: args[0]?.workflowId,
        });
        console.warn(message, ...args);
      },
      error(message, ...args) {
        record?.("host.error", {
          error: new Error(message),
          workflowId: args[0]?.workflowId,
        });
        console.error(message, ...args);
      },
    },
    execFile: observed,
  };
  const prefix =
    join(
      dataDirectory,
      "managed-worktrees",
      digest(automationScope(id, "main")),
    ) + "/";
  const key = (path) => managedWorkspaceId(id, path);
  function verifyTree(path) {
    const [flow, task, extra] = path.slice(prefix.length).split("/");
    if (!flow || !task || extra || realpathSync(path) !== path)
      throw Error("Invalid managed path");
    const dest = repository.target(flow);
    const pointer = readFileSync(join(path, ".git"), "utf8").trimEnd();
    const meta = pointer.slice(8),
      parent = join(dest.root, ".git", "worktrees");
    if (
      !pointer.startsWith("gitdir: ") ||
      meta !== join(parent, basename(meta)) ||
      realpathSync(meta) !== meta ||
      readFileSync(join(meta, "commondir"), "utf8").trim() !== "../.." ||
      readFileSync(join(meta, "gitdir"), "utf8").trimEnd() !==
        join(path, ".git")
    )
      throw Error("Wrong worktree registration");
    const branch =
      "ref: refs/heads/" + managedBranch(basename(prefix), flow, task);
    if (
      !permitWrite(
        join(dest.root, ".git"),
        resolve(meta, "../.."),
        realpathSync(join(path, ".git")) === join(path, ".git"),
        readFileSync(join(meta, "HEAD"), "utf8").trimEnd() === branch,
      )
    )
      throw Error("Wrong workflow branch");
  }
  const safe = { ...host, execFile: guardedHostExecution(observed, policy) };
  if (
    realpathSync(
      await gitValue(safe, root, ["rev-parse", "--show-toplevel"]),
    ) !== root
  )
    throw Error("Select the Git root");
  const main = {
    id: "main",
    projectId: id,
    path: root,
    isMain: true,
    name: basename(root),
  };
  const ctxProject = { id, path: root, name: basename(root) };
  async function lookup({ projectId, workspaceId }) {
    if (projectId !== id) throw Error("Wrong project");
    if (workspaceId === main.id)
      return { project: ctxProject, workspace: main };
    let registry = root;
    if (repository && existsSync(prefix)) {
      const paths = readdirSync(prefix, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .flatMap((d) => {
          const dir = join(prefix, d.name);
          return readdirSync(dir).map((t) => join(dir, t));
        })
        .filter((p) => key(p) === workspaceId);
      if (paths.length !== 1) throw Error("Unknown managed worktree");
      verifyTree(paths[0]);
      registry = repository.target(
        paths[0].slice(prefix.length).split("/")[0],
      ).root;
    }
    const data = await gitValue(safe, registry, [
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]);
    const matches = data
      .split("\0")
      .filter((f) => f.startsWith("worktree "))
      .map((f) => f.slice(9))
      .filter((p) => p.startsWith(prefix) && key(p) === workspaceId);
    if (matches.length !== 1) throw Error("Unregistered managed worktree");
    const path = assertWorkspaceBoundary(
      policy,
      root,
      matches[0],
      dataDirectory,
      packageRoot,
    );
    return {
      project: ctxProject,
      workspace: {
        id: workspaceId,
        projectId: id,
        path,
        isMain: false,
        provider: { id: "git", metadata: { isGitWorktree: true } },
      },
    };
  }
  // Validate the project and private state root before recovery can start.
  privateStateRoot(dataDirectory);
  assertWorkspaceBoundary(policy, root, root, dataDirectory, packageRoot);
  const runtime = await openControlPlane(host, {
    ...(modelRecovery ? {modelRecovery:{projectId:id,...(modelRecovery===true?{}:{reviewed:modelRecovery})}} : {}),
    ...(localWindowsBuild ? {localWindowsBuild} : {}),
    ...(requireVerificationLanes === true ? {requireVerificationLanes:true} : {}),
    workspaces: { resolve: lookup },
    ...(repository && {
      repositoryFor: (workflowId) => repository.target(workflowId).root,
    }),
    studioPlans,
    pool,
    reporting: reporting && {
      ...reporting,
      projectId: id,
      workspaceId: main.id,
    },
  });
  try {
    const ctx = { project: ctxProject, workspace: main, signal };
    const unsubscribe = runtime.watchActivity({ ...ctx, send: notify });
    const request = (operation, input) => {
      if (repository && operation === "create")
        repository.target(input.id, true);
      return runtime.request({ ...ctx, operation, input });
    };
    return {
      label: basename(root),
      models: policy.models,
      destinations: policy.publication,
      request,
      async workspace(path) {
        const r = await lookup({ projectId: id, workspaceId: key(path) });
        if (r.workspace.path !== path) throw Error("Workspace mismatch");
        return r.workspace;
      },
      search(needle, limit) {
        return searchProject(dataDirectory, id, main.id, needle, limit);
      },
      async metrics() {
        return qualityHistory(dataDirectory, id, main.id);
      },
      participants(workflowId, offset, claim) {
        return participantRecords(dataDirectory, id, main.id, workflowId, offset, claim);
      },
      usage(workflowId) {
        return executionUsage(dataDirectory, id, main.id, workflowId);
      },
      attempt(input, task, catalog, distinct) {
        const ledger = new AutopilotLedger(
          join(dataDirectory, "autopilot.sqlite"),
        );
        try {
          return attemptSettings(
            ledger,
            id,
            main.id,
            input,
            task,
            catalog,
            distinct,
          );
        } finally {
          ledger.close();
        }
      },
      async inspect(workflowId, taskId, { taskReports = false } = {}) {
        const workflow = await request("get", workflowId);
        if (!Object.hasOwn(workflow.tasks, taskId)) throw Error("Unknown task");
        const status = await request("auto.status", { workflowId });
        const registry = new AgentRegistry(
          join(dataDirectory, "agents.sqlite"),
        );
        let runs;
        try {
          runs = registry
            .listWorkflow(id, main.id, workflowId)
            .filter((r) => r.taskId === taskId);
        } finally {
          registry.close();
        }
        const ledger = new AutopilotLedger(
          join(dataDirectory, "autopilot.sqlite"),
        );
        try {
          const cfg = status?.config;
          return {
            spec: workflow.tasks[taskId].spec,
            models: cfg?.models,
            recovery: cfg?.recovery,
            maxAttempts: cfg?.maxAttempts,
            enabled: status?.enabled,
            generation: status?.generation,
            recoveryOutcomes: status?.recoveryOutcomes?.tasks,
            recoveryHistory: (status?.recoveryHistory ?? [])
              .filter((e) => e.taskId === taskId)
              .sort((a, b) => b.at - a.at)
              .slice(0, 40),
            test: cfg?.test,
            version: cfg?.quality?.version,
            tdd: cfg?.quality?.tdd,
            proof: cfg?.quality?.proof,
            runs: runs.map((b) => {
              const job = ledger.findLaunch(b);
              const evidence = ledger.evidence(b);
              const prepared = ledger.preparedTransition(b);
              const report = ledger.report(b);
              return {
                id: b.runId,
                phase: b.phase,
                seat: b.seat,
                contract: job?.contract,
                model: job?.model,
                prompt: job?.prompt,
                sha: job?.headSha,
                red: ledger.qualityReceipt(b, "red"),
                verification:
                  b.phase === "sealed" &&
                  b.evidenceRef &&
                  b.evidenceRef === evidence?.ref
                    ? JSON.parse(
                        ledger.qualityReceipt(b, "verification") ?? "null",
                      )
                    : null,
                report:
                  report?.kind === "qc" ||
                  (taskReports &&
                    report?.kind === "task" &&
                    b.phase === "sealed" &&
                    b.evidenceRef &&
                    evidence?.ref === b.evidenceRef &&
                    prepared?.details === evidence.text)
                    ? report
                    : undefined,
                evidence:
                  evidence?.ref === b.evidenceRef ? evidence : undefined,
                action: prepared?.action,
              };
            }),
          };
        } finally {
          ledger.close();
        }
      },
      async diff(workflowId, runId, namesOnly = false) {
        const wf = await request("get", workflowId);
        // The project activity feed is capped and may omit earlier reviews.
        const agents = new AgentRegistry(join(dataDirectory, "agents.sqlite"));
        let run;
        try {
          run = agents.getRun(id, main.id, workflowId, runId);
        } finally {
          agents.close();
        }
        if (
          run?.seat !== "qc" ||
          run.phase !== "sealed" ||
          !run.evidenceRef ||
          !isDurableSession(run.sessionId) ||
          wf.tasks[run.taskId]?.spec.kind !== "implementation"
        )
          throw Error("A sealed QC run is required");

        // A later attempt can replace lastQc while a review is open.
        // Only this session's sealed transition identifies the requested SHA.
        const ledger = new AutopilotLedger(
          join(dataDirectory, "autopilot.sqlite"),
        );
        let sha;
        try {
          const evidence = ledger.evidence(run);
          const prepared = ledger.preparedTransition(run);
          const action = prepared?.action;
          if (
            evidence?.ref !== run.evidenceRef ||
            evidence.sessionId !== run.sessionId ||
            evidence.kind !== "qc" ||
            prepared?.kind !== "qc" ||
            evidence.text !== prepared.details ||
            action?.type !== "qc_finalized" ||
            action.runId !== runId ||
            action.taskId !== run.taskId ||
            typeof action.headSha !== "string" ||
            !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(action.headSha)
          )
            throw Error("QC commit unavailable");
          sha = action.headSha;
        } finally {
          ledger.close();
        }
        const ws = (
          await lookup({ projectId: id, workspaceId: run.workspaceId })
        ).workspace;
        if (ws.isMain) throw Error("No isolated worktree");
        // Roam needs paths from this exact sealed QC commit, never raw patches.
        if (namesOnly) {
          const files = await git(safe, ws.path, [
            "show",
            "--no-ext-diff",
            "--no-textconv",
            "--format=",
            "--name-only",
            "-z",
            sha,
            "--",
          ]);
          if (files.exitCode !== 0) throw Error("QC files unavailable");
          return files.stdout.split("\0").filter(Boolean);
        }
        return (
          await gitValue(safe, ws.path, [
            "show",
            "--no-ext-diff",
            "--no-textconv",
            "--format=short",
            sha,
            "--",
          ])
        ).slice(0, 120000);
      },
      async close() {
        unsubscribe();
        controller.abort();
        await runtime.dispose();
      },
    };
  } catch (e) {
    controller.abort();
    await runtime.dispose();
    throw e;
  }
}
