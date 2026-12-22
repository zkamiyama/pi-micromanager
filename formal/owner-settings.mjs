import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { openStudio } from "../studio/server.mjs";
import {
  configuration,
  fixture,
  model,
  workflow,
} from "../tests/helpers/production-server-fixture.mjs";

const rows = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "OwnerSettings.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  },
)
  .trim()
  .split("\n");

// Replay both saves via the standalone HTTP handlers and read the persisted
// state. Never compare two copies of a client-side admission predicate.
const covered = new Set();
for (const row of rows) {
  const match = /^h([12]{0,3}) ([0-3]) ([123]) ([123])$/.exec(row);
  assert(match, row);
  const [, history, seen, projectResult, workflowResult] = match;
  assert(+seen <= history.length, row);
  const key = history + "/" + seen;
  assert(!covered.has(key), row);
  covered.add(key);
  const x = fixture();
  let app;
  try {
    app = await openStudio({
      project: x.project,
      state: x.state,
      models: [model],
      publication: [{ repository: "fixture/test", baseBranch: "main" }],
    });
    const post = async (op, payload, accepted = true) => {
      const result = await app.inject({
        method: "POST",
        path: "/api/" + op,
        payload,
        headers: { host: app.authority, authorization: "Bearer " + app.secret },
      });
      assert.equal(
        result.statusCode,
        accepted ? 200 : 400,
        row + " " + op + " " + result.body,
      );
      if (!accepted) assert.match(result.json().error, /Settings changed/, row);
      return result.json();
    };
    await post("create", workflow);
    const saveProject = (value, expectedProfileVersion, accept) =>
      post(
        "auto.quick.configure",
        {
          config: {
            ...configuration,
            finalization: { workspaceId: "auto", autoMerge: false },
            publication: { remote: "origin", baseBranch: "main", draft: true },
          },
          permissions: {
            default: "ask",
            actions: { "git.push": decisions[value] },
          },
          expectedProfileVersion,
        },
        accept,
      );
    const saveWorkflow = (value, expectedGeneration, accept) =>
      post(
        "auto.configure",
        {
          workflowId: workflow.id,
          config: { ...configuration, maxAttempts: +value },
          expectedGeneration,
        },
        accept,
      );
    const decisions = { 1: "ask", 2: "deny", 3: "allow" };
    const project = [null],
      local = [null];
    for (const value of history) {
      project.push((await saveProject(value, project.at(-1))).profileVersion);
      local.push((await saveWorkflow(value, local.at(-1))).generation);
    }
    const before = await post("snapshot", { workflowId: workflow.id });
    await saveProject(3, project[seen], projectResult === "3");
    await saveWorkflow(3, local[seen], workflowResult === "3");
    const after = await post("snapshot", { workflowId: workflow.id });
    assert.equal(
      after.quick.profile.permissions.actions["git.push"],
      decisions[projectResult],
      row,
    );
    assert.equal(after.auto.config.maxAttempts, +workflowResult, row);
    if (projectResult !== "3") assert.deepEqual(after.quick, before.quick, row);
    if (workflowResult !== "3") assert.deepEqual(after.auto, before.auto, row);
    assert.equal(after.auto.enabled, false);
    assert.deepEqual(after.quick.goals, []);
  } finally {
    await app?.close();
    await x.close();
  }
}
assert.equal(covered.size, 49);
console.log(covered.size * 2 + " Lean / standalone HTTP settings cases passed");
