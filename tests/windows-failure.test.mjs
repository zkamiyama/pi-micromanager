import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { windowsEvidence } from "../dist/security/windows-broker.js";
import { adapterFixture, fixtureDriver } from "./verification-fixture.mjs";

for (const [why, driver] of [
  ["crash", "process.exit(1)"],
  ["missing observation", "process.exit(0)"],
  [
    "no fence",
    fixtureDriver.slice(0, fixtureDriver.indexOf("const socket=")) +
      fixtureDriver.slice(fixtureDriver.indexOf("const {ticket,")),
  ],
  ["target missed", fixtureDriver.replace("targetMet:true", "targetMet:false")],
  [
    "unbound source",
    fixtureDriver.replace("targetMet:true,sourceDigest", "targetMet:true,sourceDigest:'0'.repeat(64)"),
  ],
  [
    "untrusted observation",
    fixtureDriver.replace("sourceDigest,trustDigest,mode", "sourceDigest,trustDigest:'0'.repeat(64),mode"),
  ],
  ["failure after writing every file", fixtureDriver + "\nprocess.exit(2)"],
]) {
  test("Preserve a failed reservation without a seal: " + why, async (t) => {
    const x = adapterFixture(t, driver),
      key = x.make(),
      job = x.request(key);
    await assert.rejects(x.adapter.execute(job), /reconcile|reservation/i);
    const file = join(x.root, job.ticket);
    assert.ok(existsSync(file + ".job") && existsSync(file + ".stop"));
    assert.equal(existsSync(file + ".verified"), false);
    await assert.rejects(x.adapter.execute(job));
    assert.throws(() => x.request(key));
  });
}
test("Ambiguous resource probes stop before reservation and cannot become a shell command", async (t) => {
  const x = adapterFixture(t, "console.log('free extra output')");
  const job = x.request(x.make(1));
  await assert.rejects(x.adapter.execute(job));
  assert.equal(existsSync(join(x.root, job.ticket + ".job")), false);
});
test("A revoked policy interrupts a running verification without a seal or replay", async (t) => {
  const x = adapterFixture(t, "setTimeout(()=>process.exit(0),10000)");
  const key = x.make(),
    job = x.request(key),
    file = join(x.root, job.ticket);
  const run = x.adapter.execute(job);
  await new Promise((resolve) => setTimeout(resolve, 100));
  writeFileSync(x.file, "{}");
  await assert.rejects(run);
  assert.ok(existsSync(file + ".stop") && !existsSync(file + ".verified"));
  assert.notEqual(windowsEvidence(x.root, key).state, "measured");
});
