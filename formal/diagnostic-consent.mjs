import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { diagnosticHome } from "../studio/diagnostic-home.mjs";

const rows = execFileSync(
  "lean",
  ["-DwarningAsError=true", "--run", "DiagnosticConsent.lean"],
  {
    cwd: new URL(".", import.meta.url),
    encoding: "utf8",
  },
)
  .trim()
  .split("\n");
const seen = new Set();
const a = crypto.randomUUID(),
  b = crypto.randomUUID();
const reply = {
  diagnosis: "d",
  evidence: "e",
  uncertainty: "u",
  repair: "r",
  regression: "t",
};
for (const row of rows) {
  const [, trace, expected] = /^([0-6]{4}) ([01]{4})$/.exec(row);
  assert(!seen.has(trace), row);
  seen.add(trace);
  let now = 0,
    model = false;
  const sent = [];
  const service = diagnosticHome(
    () => ({ provider: "faux", model: String(model) }),
    async (input) => {
      sent.push(input.id);
      return reply;
    },
    () => now,
  );
  const { ticket } = service.preview({ id: "original" }, "en", a);
  for (const [i, event] of [...trace].entries()) {
    const before = sent.length;
    switch (event) {
      case "0":
        service.preview({ id: "new" }, "en", a);
        break;
      case "1":
        service.preview({ id: "other" }, "en", b);
        break;
      case "2":
        model = !model;
        break;
      case "3":
        now += 299999;
        break;
      case "4":
        now++;
        break;
      default: {
        const result = service.ask({ ticket, confirm: event === "6" });
        if (expected[i] === "1") assert.deepEqual(await result, reply, row);
        else await assert.rejects(result, /preview/, row);
      }
    }
    assert.equal(sent.length - before, +expected[i], row);
  }
  assert.deepEqual(sent, expected.includes("1") ? ["original"] : [], row);
}
assert.equal(seen.size, 7 ** 4);
console.log(
  seen.size,
  "Lean / diagnostic preview and consent histories passed",
);
