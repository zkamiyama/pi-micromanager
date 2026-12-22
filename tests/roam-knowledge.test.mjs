import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { knowledgeOperation } from "../studio/roam-knowledge.mjs";
import { evidenceFor } from "../studio/supervision.mjs";
import { searchWorkspace } from "../studio/evidence.mjs";
import { workspace } from "../studio/workspace.mjs";

test("Roam edits the same project memory as Home and preserves the reviewed scope on the next goal", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mm-roam-notes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const projects = {};
  for (const key of ["alpha", "beta"]) {
    const dir = projects[key] = join(root, key);
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    execFileSync("git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=demo@example.org",
      "commit", "--allow-empty", "-qm", "base"]);
  }
  const requests = [];
  const open = () => workspace({
    projects, state: join(root, "state"), models: [{ provider: "faux", model: "faux-1" }],
    semanticMemory: false,
  }, () => {}, async (_config, req) => {
    requests.push(req);
    return { message: "ok", tasks: [] };
  });
  let engine = await open();
  t.after(() => engine.close());
  const project = "alpha";
  const call = (op, input) => knowledgeOperation(engine, "knowledge." + op, { project, ...input });
  const { revision } = await engine.execute("memory.list", { project });
  const text = "Keep this project's external API stable";
  const created = await call("save", { text, pinned: true, revision });
  assert.equal((await engine.execute("memory.list", { project })).items[0].text, text);
  assert.deepEqual((await call("list", { project: "beta" })).items, []);
  await engine.close();
  engine = await open();
  const saved = await call("list");
  assert.deepEqual(saved, created);
  const id = saved.items[0].id;
  const question = "Can we start?";
  const preview = await call("preview", { text: question, revision: saved.revision });
  assert.equal(preview.hints[0].text, text);
  const plan = { text: question, current: project, memoryDigest: preview.memoryDigest };
  await engine.execute("plan", plan);
  assert.deepEqual(requests[0].projectMemory, preview.hints);
  const edited = await call("save", { text: "変更は厳禁", pinned: false, revision: saved.revision, id });
  await assert.rejects(call("forget", { revision: saved.revision, id }), /changed/);
  await assert.rejects(call("save", { revision: edited.revision, text, pinned: true, project: "beta" }), /changed/);
  await assert.rejects(engine.execute("plan", plan), /selected notes changed/);
  assert.equal(requests.length, 1);
  assert.equal((await call("preview", { text: question, revision: edited.revision })).hints.length, 0);
  assert.deepEqual((await call("forget", { id, revision: edited.revision })).items, []);
  assert.deepEqual((await call("search", { query: "unseen" })).excerpt, []);
});

test("The reviewed cross-project excerpt is exactly what Studio accepts and omits private fields", async () => {
  const finding = {
    workflowId: "demo", taskId: "parser", runId: "qc-1", headSha: "c".repeat(40),
    attempt: 1, kind: "qc", outcome: "fail", at: "2026-01-02", summary: "Missing boundary",
    counterexample: "Boundary report", privateDiagnostic: "private session",
    checks: [{ id: 1, verdict: "fail", file: "parser.ts", line: 20, evidence: "boundary missing" }],
  };
  const hosts = new Map(["alpha", "beta"].map((id) => [id, {
    search: () => [{ ...finding, workflowId: id + "-demo" }],
  }]));
  const routing = "a".repeat(64);
  const engine = {
    async execute(op, input) {
      if (op === "overview") {
        assert.deepEqual(input, { activity: {} });
        return { defaultProfile: { routing }, projects: [{ id: "alpha" }], profiles: { alpha: { routing } } };
      }
      assert.equal(op, "evidence.search");
      assert.deepEqual(input, { query: "boundary" });
      return searchWorkspace(hosts, input);
    },
  };
  const query = "boundary";
  for (const project of ["", "alpha"]) {
    const result = await knowledgeOperation(engine, "knowledge.search", { project, query });
    assert.equal(result.routing, routing);
    assert.deepEqual(result.rows.map((m) => m.project), ["alpha", "beta"]);
    assert.doesNotMatch(JSON.stringify(result), /private session/);
    assert.deepEqual(JSON.parse(JSON.stringify(result.excerpt)),
      JSON.parse(JSON.stringify(evidenceFor(hosts, query, result.evidenceDigest))));
  }
  const reviewed = await knowledgeOperation(engine, "knowledge.search", { query, project: "alpha" });
  finding.summary = "Revised";
  assert.throws(() => evidenceFor(hosts, query, reviewed.evidenceDigest), /Evidence changed/);
});

test("Roam cannot submit partial edits, arbitrary arguments or a different command, or see raw failures", async () => {
  let calls = 0;
  const engine = { execute() { calls++; throw Error("private server diagnostic"); } };
  const project = "alpha", revision = "a".repeat(64);
  for (const [action, input] of [
    ["list", { project, dir: "/home" }], ["list", { project: "" }], ["list", null],
    ["forget", { project, revision }], ["save", { project, revision, text: "ok", pinned: "yes" }],
    ["save", { project, revision, text: "a".repeat(361), pinned: true }],
    ["preview", { project, revision, text: "ok", bind: false }],
    ["search", { project, query: "q".repeat(121) }], ["search", { project, query: " " }],
    ["launch", { project }], ["__proto__", { project }],
  ]) await assert.rejects(knowledgeOperation(engine, "knowledge." + action, input));
  assert.equal(calls, 0);
  await assert.rejects(knowledgeOperation(engine, "knowledge.list", { project }),
    (e) => e.publicMessage === true && !e.message.includes("private server diagnostic"));
  assert.equal(calls, 1);
});
