import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai/providers/faux";
import { projectMemory, selectHints } from "../studio/project-memory.mjs";
import { workspace } from "../studio/workspace.mjs";

function fixture(t, rows = []) {
  const state = mkdtempSync(join(tmpdir(), "mm-memory-"));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const roots = new Map([
    ["app", "/one"],
    ["web", "/two"],
  ]);
  const hosts = new Map(
    [...roots.keys()].map((id) => [id, { search: () => rows }]),
  );
  const memory = projectMemory(state, roots, hosts);
  const call = (op, input = {}) =>
    memory.execute("memory." + op, { project: "app", ...input });
  const add = (revision, text, extra = {}) =>
    call("save", { revision, text, pinned: false, ...extra });
  return { state, roots, hosts, memory, call, add };
}

test("project notes survive restart, edits replace old text and writes require the current project revision", async (t) => {
  const { state, roots, hosts, call, add, memory } = fixture(t);
  const { revision } = await call("list");
  assert.deepEqual(readdirSync(state), []);
  for (const text of [
    "",
    "x".repeat(361),
    "Bearer a",
    "abc\nsecret",
    "ｔｏｋｅｎ",
    "パスワードは合成例",
  ])
    await assert.rejects(add(revision, text), /sensitive/);
  const a = await add(revision, "認証方式はJWTを使う");
  const id = a.items[0].id;
  assert.equal((await memory.recall("app", "認証について")).hints.length, 1);
  assert.equal((await memory.recall("app", "画像について")).hints.length, 0);
  await assert.rejects(add(revision, "late"), /changed/);
  await assert.rejects(add(a.revision, "leak", { project: "web" }), /changed/);
  await assert.rejects(add(a.revision, "認証方式はjwtを使う"), /already/);
  const b = await add(a.revision, "認証方式はOAuthを使う", {
    id,
    pinned: true,
  });
  const restart = projectMemory(state, roots, hosts);
  assert.deepEqual(await restart.execute("memory.list", { project: "app" }), b);
  assert.deepEqual((await restart.recall("web", "認証")).hints, []);
  assert.match(
    (await restart.recall("app", "unrelated")).hints[0].text,
    /OAuth/,
  );
  roots.set("app", "/new");
  assert.deepEqual((await restart.recall("app", "認証")).hints, []);
  roots.set("app", "/one");
  const c = await call("forget", { id, revision: b.revision });
  assert.deepEqual(c.items, []);
  assert.deepEqual((await restart.recall("app", "認証")).hints, []);
  const file = join(
    state,
    readdirSync(state).find((n) => n.endsWith(".sqlite")),
  );
  assert.equal(statSync(file).mode & 0o777, 0o600);
  symlinkSync(file, file + "-wal");
  await assert.rejects(restart.recall("app", "認証"), /Unsafe/);
});

test("a retired or forged QC candidate cannot be saved as a reference, and search alone never promotes one", async (t) => {
  const row = {
    kind: "qc",
    runId: "qc-1",
    workflowId: "w",
    headSha: "a".repeat(40),
    outcome: "fail",
    summary: "認証の失敗",
    counterexample: "[withheld]",
  };
  const rows = [
    row,
    { ...row, outcome: "pass" },
    { ...row, summary: "password" },
  ];
  const { call, add, memory } = fixture(t, rows);
  const { revision, suggestions } = await call("list");
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].text, row.summary);
  assert.deepEqual((await memory.recall("app", "認証")).hints, []);
  await assert.rejects(add(revision, "認証", { runId: "forged" }), /QC/);
  const { runId } = suggestions[0];
  rows.shift();
  await assert.rejects(add(revision, "認証", { runId }), /QC/);
  rows.push(row);
  const saved = await add(revision, "認証の境界をテストする", { runId });
  assert.match(saved.items[0].source, /qc-1/);
  assert.equal(saved.suggestions.length, 0);
  assert.equal((await memory.recall("app", "認証")).hints.length, 1);
});

test("only one concurrent edit wins, pin and context limits hold", async (t) => {
  const { call, add, memory } = fixture(t);
  const { revision } = await call("list");
  const edits = await Promise.allSettled(
    ["one", "two"].map((text) => add(revision, text)),
  );
  assert.equal(edits.filter((e) => e.status === "fulfilled").length, 1);
  let list = await call("list");
  for (let i = 0; i < 8; i++)
    list = await add(list.revision, "authentication version " + i, {
      pinned: i < 4,
    });
  await assert.rejects(add(list.revision, "over", { pinned: true }), /four/);
  assert.equal((await memory.recall("app", "other")).hints.length, 4);
  assert.equal((await memory.recall("app", "authentication")).hints.length, 6);
});

test("time decay uses the edit date, inactive notes stay visible only to the owner", () => {
  const items = [91, 60, 1, 366].map((days) => ({
    text: "parser " + days,
    pinned: days === 366,
    updatedAt: new Date(Date.now() - days * 86400000).toISOString(),
  }));
  assert.deepEqual(
    selectHints({}, items, "parser").map((x) => x.text),
    ["parser 366", "parser 1", "parser 60"],
  );
});

function configFor(t) {
  const root = mkdtempSync(join(tmpdir(), "mm-remember-"));
  const app = join(root, "app"),
    modelAuthFile = join(root, "auth.json");
  mkdirSync(app);
  const git = (...args) =>
    execFileSync("git", args, { cwd: app, stdio: "pipe" });
  git("init", "-b", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "base",
  );
  writeFileSync(modelAuthFile, "{}", { mode: 0o600 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    projects: { app },
    state: join(root, "state"),
    modelAuthFile,
    models: [{ provider: "faux", model: "faux-1" }],
  };
}

test("Home recall reaches the actual Pi Durable provider boundary only on the current relevant turn", async (t) => {
  const config = configFor(t);
  const models = createModels(),
    faux = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(faux.provider);
  t.mock.method(ModelRuntime, "create", async () => models);
  const seen = [];
  faux.setResponses(
    Array.from({ length: 3 }, () => (ctx) => {
      seen.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage(JSON.stringify({ message: "ok", tasks: [] }));
    }),
  );
  const w = await workspace(config, () => {});
  try {
    const project = "app";
    const { revision } = await w.execute("memory.list", { project });
    const data = await w.execute("memory.save", {
      project,
      revision,
      pinned: false,
      text: "認証方式はQuartzRainを使う",
    });
    const plan = (text) => w.execute("plan", { current: project, text });
    const { memoryDigest } = await w.execute("memory.preview", {
      project, revision: data.revision, text: "認証の確認", bind: true,
    });
    await w.execute("plan", {current:project,text:"認証の確認",memoryDigest});
    assert.match(seen[0], /QuartzRain/);
    await plan("画像処理");
    assert.doesNotMatch(seen[1], /QuartzRain/);
    await w.execute("memory.forget", {
      project,
      revision: data.revision,
      id: data.items[0].id,
    });
    await assert.rejects(
      w.execute("plan", {current:project,text:"認証の確認",memoryDigest}),
      /selected notes changed/,
    );
    assert.equal(faux.state.callCount, 2);
    await plan("認証の確認");
    assert.doesNotMatch(seen[2], /QuartzRain/);
    assert.match(seen[2], /画像処理/);
    assert.equal(faux.state.callCount, 3);
  } finally {
    await w.close();
  }
});

test("an offline evidence ledger does not disable owner edits or fabricate citations", async (t) => {
  const { hosts, call, add } = fixture(t);
  hosts.get("app").search = () => {
    throw Error("Unavailable ledger");
  };
  const { revision, suggestions } = await call("list");
  assert.deepEqual(suggestions, []);
  await assert.rejects(add(revision, "manual", { runId: "missing" }), /QC/);
  const data = await add(revision, "manual");
  assert.deepEqual(
    (await call("forget", { revision: data.revision, id: data.items[0].id }))
      .items,
    [],
  );
});

test("project notes outlive the model, and changes during planning invalidate automatic start", async (t) => {
  const config = configFor(t);
  const project = "app";
  const w = await workspace(config, () => {});
  let saved;
  try {
    const { revision } = await w.execute("memory.list", { project });
    saved = await w.execute("memory.save", {
      project,
      revision,
      text: "Use project specific fixtures",
      pinned: true,
    });
  } finally {
    await w.close();
  }
  config.models = [{ provider: "faux", model: "faux-2" }];
  const another = await workspace(
    config,
    () => {},
    async (_, input) => {
      if (!input.current) {
        assert.equal(input.projectMemory, undefined);
        return { message: "all", tasks: [] };
      }
      assert.equal(input.projectMemory[0].text, saved.items[0].text);
      await another.execute("memory.forget", {
        project,
        revision: saved.revision,
        id: saved.items[0].id,
      });
      return {
        message: "stale",
        tasks: [
          {
            project,
            goal: "Build a parser",
            steps: [
              {
                title: "Read",
                requirements: "Read file",
                constraints: "Local",
                nonGoals: "No writes",
                criteria: ["Read", "No writes"],
                after: [],
              },
            ],
          },
        ],
      };
    },
  );
  try {
    await another.execute("plan", { text: "All projects" });
    await assert.rejects(
      another.execute("plan", {
        current: project,
        text: "Build parser",
        autoStart: true,
        requestId: crypto.randomUUID(),
      }),
      /Memory changed/,
    );
    assert.deepEqual((await another.execute("overview")).projects[0].tasks, []);
  } finally {
    await another.close();
  }
});
