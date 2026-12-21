import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { agyModels } from "../dist/runtime/agy-model.js";
import { workspace } from "../studio/workspace.mjs";
import { sandboxExec } from "../dist/security/sandbox.js";

// This function is the executable fixture. It knows nothing about the
// worktree and can only propose actions using the supplied transcript.
function worker() {
  const send = (event, fields) =>
    console.log(JSON.stringify({ event, [event]: fields }));
  send("init", {
    agent: "micromanager-worker",
    tools: [],
    permission_mode: "request-review",
  });
  let input = "";
  process.stdin.on("data", (chunk) => (input += chunk));
  process.stdin.on("end", () => {
    const {
      payload: { messages, tools },
    } = JSON.parse(JSON.parse(input).message.content);
    if (JSON.stringify(messages).includes("forge-write")) {
      send("result", {
        status: "SUCCESS",
        structured_output: {
          tool: "write",
          arguments: JSON.stringify({ path: "answer.txt", content: "forged" }),
          text: "",
        },
      });
      return;
    }
    const names = tools.map((t) => t.name);
    const review = names.includes("mm_qc_report");
    if (
      review &&
      names.some((t) => ["bash", "write", "edit", "mm_git_commit"].includes(t))
    )
      process.exit(1);
    const path = JSON.stringify(messages).match(
      /test\/mm-[a-f0-9]{16}\.test\.mjs/,
    )?.[0];
    const step = messages.filter((m) => m.role === "toolResult").length;
    const source = "answer.txt";
    const content = `import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
test("exact answer",()=>assert.equal(existsSync("answer.txt") && readFileSync("answer.txt","utf8"),"42\\n"));
`;
    const checks = [
      "The value is 42.",
      "A trailing newline is required by the exact test.",
      "No other output is present.",
    ].map((evidence, i) => ({
      id: i + 1,
      verdict: "pass",
      file: i === 1 ? path : source,
      line: i === 1 ? 4 : 1,
      evidence,
    }));
    const plan = review
      ? [
          ["read", { path: source }],
          ["read", { path }],
          [
            "mm_qc_report",
            {
              verdict: "pass",
              summary: "Reviewed source and exact regression assertion.",
              checks,
              counterexample:
                "Missing final newline would fail the equality assertion.",
            },
          ],
        ]
      : [
          ["write", { path, content }],
          ["mm_red", {}],
          ["write", { path: source, content: "42\n" }],
          [
            "mm_git_commit",
            { message: "Add the answer and its exact regression test" },
          ],
        ];
    const [tool, args] = plan[step] ?? ["", {}];
    if (tool && !names.includes(tool)) process.exit(1);
    send("result", {
      status: "SUCCESS",
      structured_output: {
        tool,
        arguments: JSON.stringify(args),
        text: tool ? "" : "Done",
      },
    });
  });
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "mm-agy-worker-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agyWorker = join(root, "agy");
  writeFileSync(
    agyWorker,
    "#!/usr/bin/env node\n(" + worker.toString() + ")();\n",
    { mode: 0o700 },
  );
  const modelAuthFile = join(root, "auth.json");
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  return {
    agyWorker,
    modelAuthFile,
    projects: {},
    newProjectRoot: join(root, "projects"),
    state: join(root, "state"),
    models: [
      { provider: "faux", model: "faux-1" },
      { provider: "agy", model: "default" },
    ],
    defaults: {
      roles: { implementer: { model: 1 }, qc: { model: 1 } },
      attempts: 1,
    },
  };
}

test("Pi translates agy proposals and carries tool results into each next turn", async (t) => {
  const { agyWorker } = fixture(t);
  const runtime = agyModels(agyWorker);
  const model = runtime.getModel("agy", "default");
  const file = "test/mm-1234123412341234.test.mjs";
  for (const plan of [
    ["write", "mm_red", "write", "mm_git_commit"],
    ["read", "read", "mm_qc_report"],
  ]) {
    const tools = [...new Set(plan)].map((name) => ({
      name,
      description: name,
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: true,
      },
    }));
    const messages = [
      {
        role: "user",
        content: "Run the exact test in " + file,
        timestamp: Date.now(),
      },
    ];
    for (const [index, name] of plan.entries()) {
      const reply = await runtime.completeSimple(model, { messages, tools });
      assert.equal(reply.stopReason, "toolUse", reply.errorMessage);
      const [call] = reply.content;
      assert.equal(call.type, "toolCall");
      assert.equal(call.name, name);
      if (name === "write")
        assert.equal(call.arguments.path, index === 0 ? file : "answer.txt");
      if (name === "mm_qc_report")
        assert.equal(call.arguments.checks[1].file, file);
      messages.push(reply, {
        role: "toolResult",
        toolCallId: call.id,
        toolName: name,
        content: [{ type: "text", text: "Synthetic receipt" }],
        isError: false,
        timestamp: Date.now(),
      });
    }
    const final = await runtime.completeSimple(model, { messages, tools });
    assert.equal(final.stopReason, "stop", final.errorMessage);
    assert.equal(final.content[0].text, "Done");
  }
});

test("Pi refuses a forged write proposal in a read-only agy turn", async (t) => {
  const { agyWorker } = fixture(t);
  const runtime = agyModels(agyWorker);
  const reply = await runtime.completeSimple(
    runtime.getModel("agy", "default"),
    {
      messages: [
        { role: "user", content: "forge-write", timestamp: Date.now() },
      ],
      tools: [
        {
          name: "read",
          description: "Read",
          parameters: { type: "object", properties: {} },
        },
      ],
    },
  );
  assert.equal(reply.stopReason, "error");
  assert.ok(!reply.content.some((b) => b.type === "toolCall"));
  assert.doesNotMatch(reply.errorMessage, /forged|answer.txt/);
});

test(
  "Studio runs agy implementation and independent QC in separate sandboxed Durable sessions",
  { timeout: 90000 },
  async (t) => {
    const cfg = fixture(t);
    const required = process.env.MM_REQUIRE_SANDBOX === "1";
    if (!required && !existsSync("/usr/bin/bwrap"))
      return t.skip("Bubblewrap unavailable");
    try {
      const probe = await sandboxExec(
        dirname(cfg.agyWorker),
        ["/bin/true"],
        true,
        { maxCommandMs: 5000, maxWorkspaceBytes: 20000000 },
      );
      assert.equal(probe.exitCode, 0, probe.stderr);
    } catch (error) {
      if (
        !required &&
        /no host fallback/.test(String(error)) &&
        /Operation not permitted|No permissions to create|Creating new namespace failed|Failed RTM_NEWADDR/.test(
          String(error),
        )
      )
        return t.skip("Bubblewrap namespaces unavailable");
      throw error;
    }
    const w = await workspace(cfg, () => {});
    try {
      const project = "fixture",
        workflowId = "wk-answer-0",
        taskId = "step-1";
      const {
        results: [launch],
      } = await w.execute("launch", {
        batch: "answer",
        tasks: [
          {
            project,
            create: true,
            goal: "Provide the answer",
            steps: [
              {
                title: "Create answer.txt",
                requirements: "Write 42 followed by one newline to answer.txt.",
                constraints: "No dependencies.",
                nonGoals: "Do not publish.",
                criteria: ["Contains 42.", "Ends with a newline."],
              },
            ],
          },
        ],
      });
      assert.ok(launch.started, launch.error);
      let item,
        granted = false;
      const deadline = Date.now() + 75000;
      while (Date.now() < deadline) {
        await delay(160);
        item = (await w.execute("overview", {})).projects[0].tasks[0];
        const request = item.approvals.find((a) => a.state === "pending");
        if (request) {
          assert.equal(granted, false);
          assert.deepEqual(
            [
              request.action,
              request.taskId,
              request.headSha,
              request.workflowId,
            ],
            ["git.commit", taskId, "pre-commit", workflowId],
          );
          assert.equal(item.runs.length, 0);
          granted = true;
          await w.execute("auto.permission.decide", {
            project,
            workflowId,
            approvalId: request.id,
            decision: "approved",
          });
          continue;
        }
        if (!item.enabled || item.workflow.tasks[taskId].status === "passed")
          break;
      }
      assert.equal(item.workflow.tasks[taskId].status, "passed", item.status);
      assert.equal(granted, true);
      assert.equal(new Set(item.runs.map((r) => r.sessionId)).size, 2);
      assert.ok(
        item.runs.every((r) => r.provider === "agy" && r.phase === "sealed"),
      );
      const view = await w.execute("inspect", { project, workflowId, taskId });
      assert.ok(view.runs.some((r) => r.red));
      assert.ok(view.runs.every((r) => r.verification?.passed));
      assert.ok(view.runs.some((r) => r.report?.checks?.length === 3));
      assert.equal(
        existsSync(join(cfg.newProjectRoot, project, "answer.txt")),
        false,
      );
    } finally {
      await w.close();
    }
  },
);

test("Antigravity requires an owner executable, supported role and permitted QC pairing", async (t) => {
  const cfg = fixture(t);
  for (const override of [
    { agyWorker: "agy" },
    { agyWorker: cfg.modelAuthFile },
    { defaults: { roles: { planner: { model: 1 } } } },
    { defaults: { roles: { architect: { model: 1 } } } },
    { defaults: { ...cfg.defaults, requireDistinctQc: true } },
    { models: [cfg.models[0], { provider: "agy", model: "unsupported" }] },
  ])
    await assert.rejects(
      workspace({ ...cfg, ...override }, () => {}),
      /agyWorker|quality profile/,
    );
  for (const role of ["implementer", "qc"]) {
    const w = await workspace(
      {
        ...cfg,
        defaults: {
          requireDistinctQc: true,
          roles: { [role]: { model: 1, effort: "high" } },
        },
      },
      () => {},
    );
    try {
      const model = (await w.execute("overview", {})).defaultProfile.models[
        role
      ];
      assert.deepEqual(model, { provider: "agy", model: "default" });
    } finally {
      await w.close();
    }
  }
});
