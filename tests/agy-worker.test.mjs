import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { agyModels } from "../dist/runtime/agy-model.js";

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
