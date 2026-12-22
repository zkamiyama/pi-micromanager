import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { workspace } from "../studio/workspace.mjs";
import { draftStore } from "../studio/drafts.mjs";

// A single current client for existing storage and expiry scenarios.
// Tests for concurrent views below submit their own captured versions.
function withReview(op, input, { retentionVersion, items }) {
  return {
    ...input,
    retentionVersion,
    ...(op === "settings" ? { reviewed: items.map((d) => d.version) } : {}),
  };
}
async function draftCall(host, op, input = {}) {
  const view = await host.execute("drafts.list", {});
  if (op === "put")
    return host.execute("drafts.put", withReview(op, input, view));
  const { days, items } =
    op === "list"
      ? view
      : await host.execute("drafts." + op, withReview(op, input, view));
  return { days, items };
}

const home = { key: "home/", version: null, value: { text: "  調査中\n" } };
const step = {
  key: "step/alpha/wk-one-0/step-1",
  version: null,
  value: { text: "wait", revision: 0, runId: null },
};
const plan = {
  key: "plan/b00000000-000",
  version: null,
  value: {
    tasks: [
      {
        project: "alpha",
        goal: "",
        steps: [
          {
            title: "",
            requirements: "partial",
            constraints: "",
            nonGoals: "",
            criteria: ["one", ""],
            after: [],
          },
        ],
      },
    ],
  },
};
function config(t) {
  const root = mkdtempSync(join(tmpdir(), "drafts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    state: join(root, "state"),
    projects: {},
    newProjectRoot: join(root, "projects"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
}

test("Drafts require opt-in, survive restart and remain separate from launches and planning", async (t) => {
  const cfg = config(t);
  const open = () =>
    workspace(
      cfg,
      () => {},
      () => assert.fail("Unexpected planner request"),
    );
  let host = await open();
  t.after(() => host.close());
  const call = (op, input) => draftCall(host, op, input);
  const empty = { days: 0, items: [] };
  assert.deepEqual(await call("list"), empty);
  await assert.rejects(call("put", home), /disabled/);
  await assert.rejects(call("settings", { days: 2 }), /Invalid/);
  assert.deepEqual(await call("settings", { days: 7 }), { days: 7, items: [] });
  const { version } = await call("put", home);
  assert.ok(version);
  await call("put", plan);
  const saved = await call("list");
  assert.equal(saved.items.length, 2);
  assert.deepEqual(
    saved.items.find((x) => x.key === plan.key).value,
    plan.value,
  );
  assert.deepEqual(
    saved.items.find((x) => x.key === home.key).value,
    home.value,
  );
  await host.close();
  host = await open();
  assert.deepEqual(await call("list"), saved);
  assert.deepEqual((await host.execute("overview")).projects, []);
  const next = await call("put", { ...home, version, value: { text: "new" } });
  assert.notEqual(next.version, version);
  for (const value of [home.value, null]) {
    await assert.rejects(call("put", { ...home, value, version }), /changed/);
    await assert.rejects(call("put", { ...home, value }), /changed/);
  }
  assert.deepEqual(
    await call("put", { ...home, version: next.version, value: null }),
    { version: null },
  );
  await assert.rejects(
    call("put", { ...home, version: next.version }),
    /changed/,
  );
  assert.deepEqual(await call("settings", { days: 0 }), empty);
  await assert.rejects(call("put", home), /disabled/);
  assert.deepEqual(await call("settings", { days: 1 }), { days: 1, items: [] });
});

test("Draft metadata is bounded by project roots and explicit editable fields", (t) => {
  const cfg = config(t);
  const state = mkdtempSync(join(tmpdir(), "scoped-drafts-"));
  const store = draftStore(
    { ...cfg, state, projects: { alpha: "/repos/alpha" } },
    (id) => id === "alpha",
  );
  t.after(() => {
    store.close();
    rmSync(state, { recursive: true, force: true });
  });
  const call = (op, input = {}) =>
    store.execute(
      "drafts." + op,
      op === "list"
        ? input
        : withReview(op, input, store.execute("drafts.list", {})),
    );
  call("settings", { days: 30 });
  call("put", step);
  call("put", { ...home, key: "home/alpha" });
  const task = plan.value.tasks[0];
  for (const invalid of [
    { ...step, key: "step/beta/wk-one-0/step-1" },
    { ...step, key: "step/alpha/wk-one-0/step-1/other" },
    { ...step, value: { ...step.value, sessionId: "private" } },
    { ...step, value: { ...step.value, revision: -1 } },
    { ...step, value: { ...step.value, next: "false" } },
    { ...home, key: "home/beta" },
    { ...home, value: { text: "x".repeat(16001) } },
    { ...home, value: { text: "x", apiKey: "secret" } },
    { ...plan, value: { tasks: [{ ...task, create: true }] } },
    { ...plan, value: { tasks: [{ ...task, reviewedProfile: "stale" }] } },
    {
      ...plan,
      value: {
        tasks: [{ ...task, steps: [{ ...task.steps[0], command: "command" }] }],
      },
    },
    {
      ...plan,
      value: {
        tasks: [{ ...task, steps: [{ ...task.steps[0], after: [1] }] }],
      },
    },
  ])
    assert.throws(() => call("put", invalid), /Invalid/);
  assert.equal(call("list").items.length, 2);
  const other = draftStore(
    { ...cfg, state, projects: { alpha: "/new/alpha" } },
    () => true,
  );
  try {
    const { days, items } = other.execute("drafts.list", {});
    assert.deepEqual({ days, items }, { days: 0, items: [] });
  } finally {
    other.close();
  }
});

test("Editing resets expiry. Longer retention never resurrects expired text", async (t) => {
  const cfg = config(t);
  const w = await workspace(cfg, () => {});
  t.after(() => w.close());
  const call = (op, input) => draftCall(w, op, input);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const day = 86400000;
  await call("settings", { days: 1 });
  const { version } = await call("put", home);
  await call("put", plan);
  now += day / 2;
  await call("put", { ...home, version });
  now += day / 2;
  const saved = await call("settings", { days: 30 });
  assert.deepEqual(
    saved.items.map((x) => x.key),
    [home.key],
  );
  now += day / 2;
  assert.deepEqual((await call("settings", { days: 1 })).items, []);
});

test("Storage limits reject excess entries without evicting or replacing previous work", async (t) => {
  const cfg = config(t);
  const w = await workspace(cfg, () => {});
  t.after(() => w.close());
  const call = (op, input) => draftCall(w, op, input);
  await call("settings", { days: 7 });
  const first = await call("put", plan);
  const task = plan.value.tasks[0];
  const bytes = (n) => ({
    ...plan,
    version: first.version,
    value: {
      tasks: [
        {
          ...task,
          goal: "文".repeat(n),
          steps: Array(8).fill({
            ...task.steps[0],
            requirements: "文".repeat(n),
          }),
        },
      ],
    },
  });
  await assert.rejects(call("put", bytes(10000)), /limit/);
  assert.deepEqual((await call("list")).items[0].value, plan.value);
  const other = (i) => ({ ...plan, key: "plan/b" + i });
  for (let i = 1; i < 128; i++) await call("put", other(i));
  await assert.rejects(call("put", other(128)), /limit/);
  await call("put", { ...plan, version: first.version, value: null });
  await call("put", other(128));
  assert.equal((await call("list")).items.length, 128);
  await call("settings", { days: 0 });
  await call("settings", { days: 1 });
  for (let i = 0; i < 10; i++)
    await call("put", { ...other(i), value: bytes(7500).value });
  await assert.rejects(
    call("put", { ...other(10), value: bytes(7500).value }),
    /limit/,
  );
  assert.equal((await call("list")).items.length, 10);
});

test("Older workspaces with port-specific preferences require fresh consent", async (t) => {
  const cfg = config(t);
  let w = await workspace(cfg, () => {});
  await draftCall(w, "settings", { days: 7 });
  await draftCall(w, "put", home);
  await w.close();
  const db = new DatabaseSync(join(cfg.state, "drafts.sqlite"));
  db.exec("DROP TABLE launch_preferences");
  db.close();
  w = await workspace(cfg, () => {});
  t.after(() => w.close());
  const prefs = await w.execute("launch.preferences", {});
  assert.equal(prefs.autoStart, false);
  assert.equal(prefs.autoFollow, false);
  assert.deepEqual(
    (await w.execute("drafts.list", {})).items[0].value,
    home.value,
  );
});

test("Home preferences persist independently of drafts and reject stale tabs", async (t) => {
  const cfg = config(t);
  let w = await workspace(cfg, () => {});
  t.after(() => w.close());
  const preferences = (input = {}) => w.execute("launch.preferences", input);
  const initial = await preferences();
  assert.equal(initial.autoStart, true);
  assert.equal(initial.autoFollow, true);
  await assert.rejects(
    preferences({ ...initial, autoFollow: "false" }),
    /Invalid/,
  );
  const changed = await preferences({ ...initial, autoFollow: false });
  await assert.rejects(
    preferences({ ...initial, autoStart: false }),
    /changed/,
  );
  await draftCall(w, "settings", { days: 7 });
  await draftCall(w, "settings", { days: 0 });
  await w.close();
  w = await workspace(cfg, () => {});
  assert.deepEqual(await preferences(), changed);
  await w.close();
  w = await workspace(
    { ...cfg, newProjectRoot: cfg.newProjectRoot + "-other" },
    () => {},
  );
  assert.equal((await preferences()).autoFollow, true);
});

test("Revoking approval during planning prevents an automatic launch", async (t) => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const w = await workspace(
    config(t),
    () => {},
    async () => {
      calls++;
      started.resolve();
      await release.promise;
      return {
        message: "Ready",
        tasks: [
          {
            project: "example",
            goal: "Example",
            steps: [
              {
                title: "Read",
                requirements: "Read existing files",
                constraints: "Local",
                nonGoals: "No publishing",
                criteria: ["Read", "No writes"],
                after: [],
              },
            ],
          },
        ],
      };
    },
  );
  t.after(() => w.close());
  const send = (follow) =>
    w.execute("plan", {
      text: "Build example",
      requestId: crypto.randomUUID(),
      autoStart: true,
      follow,
    });
  const initial = await w.execute("launch.preferences", {});
  const pending = send(false);
  await started.promise;
  const off = await w.execute("launch.preferences", {
    ...initial,
    autoStart: false,
  });
  release.resolve();
  await assert.rejects(pending, /preferences changed/);
  await assert.rejects(send(false), /preferences changed/);
  await w.execute("launch.preferences", {
    ...off,
    autoStart: true,
    autoFollow: false,
  });
  await assert.rejects(send(true), /preferences changed/);
  assert.equal(calls, 1);
  assert.deepEqual((await w.execute("overview")).projects, []);
});

test("Tabs cannot spend twice on one saved revision, including across launch and restart", async (t) => {
  const cfg = config(t);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const open = () =>
    workspace(
      cfg,
      () => {},
      async () => {
        calls++;
        started.resolve();
        await release.promise;
        return {
          message: "Planning",
          tasks: [
            {
              project: "example",
              goal: "Review the file",
              steps: [
                {
                  title: "Read",
                  requirements: "Read existing files",
                  constraints: "Local",
                  nonGoals: "No publishing",
                  criteria: ["Read", "No writes"],
                  after: [],
                },
              ],
            },
          ],
        };
      },
    );
  let w = await open();
  t.after(() => w.close());
  await draftCall(w, "settings", { days: 7 });
  const { version } = await draftCall(w, "put", home);
  const payload = {
    current: "",
    text: home.value.text,
    draftVersion: version,
    requestId: crypto.randomUUID(),
    autoStart: true,
  };
  const submit = (overrides = {}) =>
    w.execute("plan", { ...payload, ...overrides });
  const other = () => submit({ requestId: crypto.randomUUID() });
  const first = submit();
  await started.promise;
  try {
    await assert.rejects(other(), /already being planned/);
    await assert.rejects(
      submit({ autoStart: false, requestId: undefined }),
      /already being planned/,
    );
    assert.equal(calls, 1);
    // The newer edit can even be byte-for-byte identical.
    const newer = await draftCall(w, "put", { ...home, version });
    assert.notEqual(newer.version, version);
    release.resolve();
    const startedPlan = await first;
    assert.ok(startedPlan.launch.results[0].started);
    await w.close();
    w = await open();
    const { items } = await w.execute("drafts.list", {});
    assert.deepEqual(
      items.map((d) => d.version),
      [newer.version],
    );
    assert.equal((await submit()).replayed, true);
    await assert.rejects(other(), /already submitted/);
    await assert.rejects(
      submit({
        requestId: crypto.randomUUID(),
        draftVersion: newer.version,
        text: "different",
      }),
      /Draft changed/,
    );
    assert.equal(calls, 1);
    assert.equal((await w.execute("overview")).projects[0].tasks.length, 1);
  } finally {
    release.resolve();
    await first.catch(() => {});
  }
});

test("Review-only requests claim a revision without authorizing a launch", async (t) => {
  const entered = Promise.withResolvers(),
    gate = Promise.withResolvers();
  let calls = 0;
  const w = await workspace(
    config(t),
    () => {},
    async () => {
      calls++;
      entered.resolve();
      await gate.promise;
      return {
        message: "Preview",
        tasks: [
          {
            project: "example",
            goal: "Review the file",
            steps: [
              {
                title: "Read",
                requirements: "Read existing files",
                constraints: "Local",
                nonGoals: "No publishing",
                criteria: ["Read", "No writes"],
                after: [],
              },
            ],
          },
        ],
      };
    },
  );
  t.after(() => w.close());
  await draftCall(w, "settings", { days: 7 });
  const { version } = await draftCall(w, "put", home);
  const input = {
    current: "",
    draftVersion: version,
    text: home.value.text,
    autoStart: false,
  };
  await assert.rejects(
    w.execute("plan", { ...input, autoStart: true }),
    /Invalid Home request ID/,
  );
  const pending = w.execute("plan", input);
  await entered.promise;
  try {
    await assert.rejects(
      w.execute("plan", {
        ...input,
        autoStart: true,
        requestId: crypto.randomUUID(),
      }),
      /already being planned/,
    );
    await assert.rejects(w.execute("plan", input), /already being planned/);
    assert.equal(calls, 1);
  } finally {
    gate.resolve();
  }
  const preview = await pending;
  assert.equal(preview.launch, undefined);
  assert.equal(preview.sourceVersion, version);
  assert.deepEqual((await w.execute("overview")).projects, []);
  const launch = {
    tasks: preview.tasks,
    batch: "first",
    sourceVersion: preview.sourceVersion,
    sourceProject: "",
  };
  const response = await w.execute("launch", launch);
  assert.ok(response.results[0].started);
  await assert.rejects(
    w.execute("launch", { ...launch, batch: "again" }),
    /already submitted/,
  );
  assert.equal(calls, 1);
});

test("A change to the draft lifetime requires every saved revision and the current policy, even after restart", async (t) => {
  const cfg = config(t);
  let host = await workspace(cfg, () => {});
  t.after(() => host.close());
  const list = () => host.execute("drafts.list", {});
  const settings = (base, days, reviewed = base.items.map((d) => d.version)) =>
    host.execute("drafts.settings", {
      days,
      reviewed,
      retentionVersion: base.retentionVersion,
    });
  const initial = await list();
  await assert.rejects(
    host.execute("drafts.settings", { days: 7 }),
    /settings changed/,
  );
  const active = await settings(initial, 7);
  await assert.rejects(host.execute("drafts.put", home), /settings changed/);
  const put = (item) =>
    host.execute("drafts.put", {
      ...item,
      retentionVersion: active.retentionVersion,
    });
  const first = await put(home);
  const one = await list();
  const second = await put(plan);
  const both = await list();
  for (const days of [0, 1, 30]) {
    await assert.rejects(settings(one, days), /list changed/);
    await assert.rejects(
      settings(both, days, [first.version, first.version]),
      /list changed/,
    );
    assert.deepEqual(await list(), both);
  }
  const off = await settings(both, 0, [second.version, first.version]);
  assert.deepEqual(off.items, []);
  await host.close();
  host = await workspace(cfg, () => {});
  assert.deepEqual(await list(), off);
  const again = await settings(off, 7);
  assert.notEqual(again.retentionVersion, active.retentionVersion);
  await assert.rejects(put(home), /settings changed/);
  await assert.rejects(settings(active, 0), /settings changed/);
  assert.deepEqual(await list(), again);
});
