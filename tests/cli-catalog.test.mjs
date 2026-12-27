import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withCliModels } from "../application/cli-catalog.mjs";
import { modelChoices } from "../studio/model-choices.mjs";

test("Pi discovery projects IDs only, deduplicates and restores roles by identity", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-models-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = { models: [{ provider: "p", model: "base" }], defaults: { roles: { supervisor: null } } };
  const extra = Array.from({ length: 60 }, (_, i) => ({ provider: "p", id: "m" + i, private: "hidden" }));
  const open = (items) => modelChoices(withCliModels(cfg, items), dir, () => true);
  const first = open([...extra, ...extra, { provider: "p", id: "base" }]);
  const { models, roles, revision } = first.list("");
  assert.equal(models.length, 61);
  assert.deepEqual(models[0], cfg.models[0]);
  assert.deepEqual(Object.keys(models[1]), ["provider", "model"]);
  first.save({ project: "", revision, roles: { ...roles, planner: 54 } });
  const next = open([{ provider: "a", id: "new" }, ...extra]).list("");
  assert.deepEqual(next.models[next.roles.planner], models[54]);
  assert.notEqual(next.revision, revision);
});
