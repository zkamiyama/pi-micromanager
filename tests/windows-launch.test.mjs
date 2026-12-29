import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { windowsEvidence, verifyLocal } from "../dist/security/windows-broker.js";
import { adapterFixture, fixtureDriver } from "./verification-fixture.mjs";

for (const project of ["invoices", "metrics"])
  for (const n of [0, 1])
    test(
      "Pinned adapter measures, seals once and revalidates independently: " + project + " " + n,
      async (t) => {
        const { adapter, request, make, root, binding } = adapterFixture(t, fixtureDriver, project);
        const key = make(n),
          job = request(key);
        await adapter.execute(job);
        const proof = windowsEvidence(root, key);
        assert.equal(proof.state, "measured");
        assert.equal(verifyLocal(root, key, proof.manifest, binding.sha256), true);
        assert.ok(adapter.verify(root, key, proof.manifest, binding.sha256));
        await assert.rejects(adapter.execute(job));
        assert.throws(() => request(key));
        assert.ok(!adapter.verify(root, key, proof.manifest, "0".repeat(64)));
        const payload = join(root, job.ticket, "0");
        const old = readFileSync(payload);
        writeFileSync(payload, "not the payload");
        assert.ok(!adapter.verify(root, key, proof.manifest, binding.sha256));
        writeFileSync(payload, old);
        writeFileSync(join(root, job.ticket + ".verified"), "substitute");
        assert.ok(!adapter.verify(root, key, proof.manifest, binding.sha256));
      },
    );
test("A known invalid or expired scope cannot reserve or execute the installed worker", async (t) => {
  const x = adapterFixture(t);
  const job = x.request(),
    prefix = join(x.root, job.ticket);
  for (const fields of [
    { deadline: 0 },
    { deadline: undefined },
    { deadline: Date.now() - 2 },
    {
      assertCurrent() {
        throw Error("cancelled");
      },
    },
  ])
    await assert.rejects(x.adapter.execute({ ...job, ...fields }));
  writeFileSync(x.script, "invalid");
  await assert.rejects(x.adapter.execute(job));
  for (const suffix of [".job", ".claimed", ".verified"]) assert.equal(existsSync(prefix + suffix), false);
});
test("Unrelated settings cannot redirect a frozen plan even with same provider labels", (t) => {
  const x = adapterFixture(t);
  const before = x.make(1);
  x.policy.profiles[1].exclusions.push("shared equipment");
  const changed = x.open(x.save());
  assert.equal(x.adapter.catalog[1].name, changed.catalog[1].name);
  assert.notEqual(before.profile, changed.profiles[1]);
  assert.throws(() => changed.verificationTrust(before));
  assert.throws(() => x.adapter.verificationTrust(before));
});
