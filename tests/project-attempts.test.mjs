import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { attemptLimits } from "../application/attempt-limits.mjs";
import { projectProfile } from "../studio/profiles.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "attempt-limit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const roots = new Map([["alpha", "/one"], ["bravo", "/two"]]);
  const base = { models: [{ provider: "faux", model: "one" }], defaults: { attempts: 6 },
    profiles: { alpha: { roles: { architect: { model: 0 } }, cascade: [{ model: 0 }] } } };
  const open = () => attemptLimits(dir, roots, base, projectProfile);
  return { open, base, roots, file: join(dir, "attempt-limits.json") };
}
test("future attempt limits obey cascade minimum and never edit the original profile", t => {
  const { open, base, roots, file } = fixture(t);
  const limits = open();
  const read = id => limits.read(id, base);
  const before = read("alpha");
  assert.equal(before.inherited, 6);
  assert.equal(before.limit, null);
  assert.deepEqual(before.choices.map(x => x.attempts), [5,6,7,8,9,10]);
  assert.deepEqual(before.choices[0], { attempts:5, qcRounds:5, stop:5 });
  assert.equal(read("bravo").choices[0].qcRounds, 3);
  assert.throws(() => read("unknown"));
  const set = (limit, version = before.version) => limits.change({project:"alpha", version, limit},base);
  for (const bad of [0, 4, 5.1, 11, Infinity, "6", false, {}, undefined])
    assert.throws(() => set(bad));
  const after = set(8);
  assert.equal(after.limit,8);
  assert.equal(statSync(file).mode & 0o777,0o600);
  assert.throws(() => set(9));
  assert.deepEqual(read("alpha"),after);
  assert.equal(projectProfile(limits.apply(base), "alpha").maxAttempts,8);
  assert.equal(projectProfile(base,"alpha").maxAttempts,6);
  assert.equal(projectProfile(limits.apply(base),"bravo").maxAttempts,6);
  assert.equal(open().read("alpha",base).limit,8);
  assert.equal(open().read("bravo",base).limit,null);
  roots.set("alpha","/moved");
  assert.equal(open().read("alpha",base).limit,null);
  roots.set("alpha","/one");
  const reset = set(null, after.version);
  assert.equal(reset.limit,null);
  assert.notEqual(reset.version,before.version);
  assert.equal(projectProfile(open().apply(base),"alpha").maxAttempts,6);
  writeFileSync(file, JSON.stringify({ bad: true }));
  assert.throws(open);
});

test("the host previews implicit recovery and rejects a model-policy race", t => {
  const { open, base } = fixture(t);
  const limits=open();
  const prior=limits.read("bravo", base);
  const changed={...base,defaults:{...base.defaults,roles:{architect:{model:0}}}};
  assert.throws(() => limits.change({project:"bravo",limit:7,version:prior.version},changed));
  const next=limits.read("bravo",changed);
  assert.deepEqual(next.choices[3],{attempts:4,qcRounds:4,stop:null});
  assert.deepEqual(next.choices[4],{attempts:5,qcRounds:5,stop:5});
});
