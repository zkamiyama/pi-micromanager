import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, linkSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digest } from "../dist/security/windows-broker.js";
import { windowsProjects } from "../application/windows-auto.mjs";
import { adapterFixture } from "./verification-fixture.mjs";

test("Enrollment and installed verification authority are not implicit in a project name or an old path", (t) => {
  const { open, file, repo, adapter } = adapterFixture(t);
  assert.equal(windowsProjects(undefined, new Map(), []).size, 0);
  assert.throws(() => open(file));
  assert.throws(() => open({ file, sha256: "0".repeat(64) }));
  assert.equal(adapter.verificationReady(repo), true);
  assert.equal(adapter.verificationReady(repo + "/wrong"), false);
  assert.throws(() =>
    windowsProjects(
      { unknown: { file, sha256: digest(readFileSync(file)) } },
      new Map([["unknown", repo]]),
      [],
    ),
  );
});
test("No worker inside a checkout, writable policy, redirection, or multiply linked executable", (t) => {
  const { script, repo, policy, open, save, file } = adapterFixture(t);
  chmodSync(file, 0o640);
  assert.throws(() => open());
  chmodSync(file, 0o600);
  const target = join(repo, "my-worker.mjs");
  writeFileSync(target, readFileSync(script), { mode: 0o600 });
  policy.runner.file = target;
  assert.throws(() => open(save()));
  const alias = script + ".alias";
  symlinkSync(script, alias);
  policy.runner.file = alias;
  assert.throws(() => open(save()));
  linkSync(script, script + ".copy");
  policy.runner.file = script;
  assert.throws(() => open(save()));
});
test("Malformed, duplicate, permissive exclusive profiles and unreviewed commands are refused", (t) => {
  const { policy, open, save } = adapterFixture(t);
  const clean = structuredClone(policy);
  for (const mutate of [
    (p) => p.profiles.push(p.profiles[0]),
    (p) => (p.profiles[1].explicit = false),
    (p) => (p.profiles[1].terms = []),
    (p) => (p.profiles[0].name = "portable"),
    (p) => (p.profiles[0].terms = ["a,b"]),
    (p) => (p.profiles[1].exclusions = ["machine.1"]),
    (p) => (p.profiles[0].command = "shell"),
    (p) => (p.profiles[0].terms = ["one", "ONE"]),
    (p) => (p.protectedInputs = ["../config"]),
    (p) => (p.runner.sha256 = "0".repeat(64)),
    (p) => (p.project = "other"),
    (p) => (p.mode = "grant"),
    (p) => (p.unavailable = [""]),
    (p) => (p.profiles = []),
  ]) {
    Object.assign(policy, structuredClone(clean));
    mutate(policy);
    assert.throws(() => open(save()));
  }
});
test("Removing a dependency or changing a separate operator grant invalidates the profile", (t) => {
  const x = adapterFixture(t);
  const file = x.file + ".dependency";
  writeFileSync(file, "fixed", { mode: 0o600 });
  x.policy.dependencies = [{ file, sha256: digest("fixed") }];
  const adapter = x.open(x.save());
  assert.equal(adapter.verificationReady(x.repo), true);
  writeFileSync(file, "revoked");
  assert.throws(() => adapter.verificationReady(x.repo));
});
test("A grant is scoped by project, physical repository, authority revision, lane and worker bytes", (t) => {
  const x = adapterFixture(t);
  const key = x.make();
  assert.equal(x.adapter.verificationTrust(key), x.binding.sha256);
  for (const change of [
    { projectId: "wrong" },
    { repository: "e".repeat(64) },
    { profile: "portable" },
    { generation: 0 },
    { orchestraWorkspaceId: "other" },
  ])
    assert.throws(() => x.adapter.verificationTrust({ ...key, ...change }));
  x.policy.profiles[0].description += " revised";
  const next = x.open(x.save());
  assert.throws(() => x.adapter.verificationReady(x.repo));
  assert.throws(() => next.verificationTrust(key));
  writeFileSync(x.script, "changed");
  assert.throws(() => next.verificationReady(x.repo));
});
