// Disposable local-owner service: a real sandbox, fake provider, no Windows access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { configuration, workflow, model, runGit } from "./helpers/production-server-fixture.mjs";
import { localHost } from "../studio/host.mjs";
import { AgentRegistry } from "../dist/runtime/registry.js";
import { AutopilotLedger } from "../dist/automation/ledger.js";
import { DatabaseSync } from "node:sqlite";
import { stopReceipt, treeSeal, inspectStoredGeneration } from "../dist/runtime/generation-checkpoint.js";
const wait = async (f, failed) => {
  const end = Date.now() + 12000;
  while (!(await f())) {
    if (Date.now() > end) throw Error("Timeout: " + (await failed()));
    await new Promise((r) => setTimeout(r, 30));
  }
};
for (const legacy of [false, true])
  test(
    "bootstrap with " +
      (legacy ? "reviewed legacy" : "joined service") +
      " model stop preserves one execution",
    async () => {
      const temp = mkdtempSync(join(tmpdir(), "mm-checkpoint-bootstrap-")),
        project = join(temp, "project"),
        state = join(temp, "state");
      mkdirSync(project);
      mkdirSync(state, { mode: 0o700 });
      runGit(project, "init", "-b", "main");
      runGit(project, "config", "user.name", "fixture");
      runGit(project, "config", "user.email", "fixture@invalid.local");
      writeFileSync(join(project, "README.fixture"), "original\n");
      runGit(project, "add", ".");
      runGit(project, "commit", "-m", "fixture");
      const models = createModels(),
        f = fauxProvider({ tokensPerSecond: 100 });
      models.setProvider(f.provider);
      const previous = ModelRuntime.create;
      ModelRuntime.create = async () => models;
      const open = (modelRecovery) =>
        localHost(
          { project, state, modelRecovery, localRetention: { autoReclaimWorktrees: false }, models: [model] },
          () => {},
          () => {},
        );
      const slow = () => fauxAssistantMessage("delayed ".repeat(5000));
      const scope = { workflowId: "wf" };
      let host;
      const status = async () => JSON.stringify(await host.request("auto.status", scope)).slice(0, 640);
      try {
        host = await open(!legacy);
        await host.request("create", {
          ...workflow,
          permissions: { default: "ask", actions: { "git.commit": "allow" } },
        });
        const { generation } = await host.request("auto.configure", {
          ...scope,
          config: { ...configuration, recovery: { supervisor: model } },
        });
        f.setResponses([
          fauxAssistantMessage([fauxToolCall("bash", { command: "echo done >> result" }, { id: "once" })], {
            stopReason: "toolUse",
          }),
          slow(),
        ]);
        await host.request("auto.start", { ...scope, expectedGeneration: generation });
        await wait(() => f.state.callCount === 2, status);
        await host.close();
        host = undefined;
        if (legacy) {
          host = await open(true);
          await wait(async () => !(await host.request("auto.status", scope)).enabled, status);
          await host.close();
          host = undefined;
        }
        const registry = new AgentRegistry(join(state, "agents.sqlite")),
          ledger = new AutopilotLedger(join(state, "autopilot.sqlite"));
        const db = new DatabaseSync(join(state, "workflows.sqlite"), { readOnly: true });
        const rev = db.prepare("select revision from workflows").get().revision;
        db.close();
        const cfg = ledger.list()[0],
          b = registry.listWorkflow(cfg.projectId, "main", "wf", "active")[0];
        const stopped = ledger.qualityReceipt(b, "host-stop");
        registry.close();
        ledger.close();
        assert.equal(!!stopped, !legacy);
        assert.equal(b.phase, "uncertain");
        assert.equal(cfg.enabled, !legacy);
        const bind = await import("../dist/automation/ledger.js");
        const { createHash } = await import("node:crypto");
        const group = createHash("sha256")
          .update(bind.automationScope(cfg.projectId, "main"))
          .digest("hex")
          .slice(0, 16);
        const cwd = join(state, "managed-worktrees", group, "wf", "task");
        const key = b.sessionId.slice(8),
          path = join(state, "durable-runs", key + ".sqlite");
        const reviewed = legacy
          ? {
              ...stopReceipt(b, cfg.generation, rev, treeSeal(cwd, b, 1024 * 1024)),
              proof: await inspectStoredGeneration(path, { key, ...model, tools: 1, requests: 2 }),
            }
          : true;
        f.setResponses([slow()]);
        const count = f.state.callCount;
        host = await open(reviewed);
        await wait(() => f.state.callCount === count + 1, status);
        const live = await host.request("agents.list", { view: "all" });
        assert.equal(live.length, 1);
        assert.equal(live[0].sessionId, b.sessionId);
        assert.equal(live[0].phase, "running");
        assert.equal(readFileSync(join(cwd, "result"), "utf8"), "done\n");
        await host.close();
        host = undefined;
        host = await open(reviewed);
        await wait(async () => !(await host.request("auto.status", scope)).enabled, status);
        assert.equal(f.state.callCount, count + 1);
      } finally {
        await host?.close();
        ModelRuntime.create = previous;
        rmSync(temp, { recursive: true, force: true });
      }
    },
  );
