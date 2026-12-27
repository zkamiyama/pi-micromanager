import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { available, canDecide, editTest } from "../dist/core/ui-admission.js";
import { qualityGate } from "../dist/automation/quality.js";
const lines = execFileSync("lean", ["--run", "Studio.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
})
  .trim()
  .split("\n");
assert.equal(lines.length, 44);
for (const line of lines) {
  const [kind, a, b, c, d, e, f] = line.split(" ");
  switch (kind) {
    case "quality":
      assert.equal(
        qualityGate(...[a, b, c, d].map((x) => x === "true")),
        e === "true",
      );
      break;
    case "decision":
      assert.equal(
        canDecide(a === "0" ? "" : a, {
          workflowId: b === "0" ? "" : b,
          state: c === "true" ? "pending" : "approved",
        }),
        d === "true",
      );
      break;
    case "phase":
      assert.equal(available(a.split(".").pop()), b === "true");
      break;
    case "edit": {
      const initial = {
        finalization: { autoMerge: a === "true" },
        models: { qc: { effort: "low" } },
        test: { file: "node", timeoutMs: 109000, args: ["--test"] },
        permissions: ["allow"],
      };
      const next = editTest(initial, "npm", initial.test.args);
      next.test.args.push("case.test.js");
      assert.deepEqual(initial.test.args, ["--test"]);
      assert.deepEqual(
        [
          next.test.file,
          String(next.finalization.autoMerge),
          String(next.test.timeoutMs),
          next.models.qc.effort,
          ...next.permissions,
        ],
        [b, c, d, e, f],
      );
      assert.equal(initial.test.file, "node");
      break;
    }
    default:
      throw Error(line);
  }
}
console.log("44 Lean / TypeScript conformance cases passed");
await import("./report-routing.mjs");
import "./parallel.mjs";
import "./memory.mjs";
await import("./cascade.mjs");
await import("./clarification.mjs");
await import("./home-launch.mjs");
await import("./user-comparison.mjs");
await import("./user-consent.mjs");
await import("./user-views.mjs");
await import("./user-control.mjs");
await import("./user-memory.mjs");
await import("./user-draft.mjs");
await import("./owner-decision.mjs");
await import("./owner-messages.mjs");
await import("./owner-settings.mjs");
await import("./held-evidence.mjs");
await import("./planner-settlement.mjs");
await import("./role-selection.mjs");
await import("./diagnostic-consent.mjs");
await import("./draft-retention.mjs");
await import("./parallel-recovery.mjs");
await import("./recovery-choices.mjs");
await import("./roam-intervention.mjs");
await import("./roam-owner.mjs");
await import("./roam-draft.mjs");
await import("./parallel-baseline.mjs");
await import("./publication-source.mjs");
await import("./roam-transitions.mjs");
await import("./core-diagnosis.mjs");
await import("./roam-continuity.mjs");
await import("./roam-results.mjs");
await import("./roam-approvals.mjs");
execFileSync("lean", ["-DwarningAsError=true", "DeviceNotice.lean"], {
  cwd: new URL(".", import.meta.url), stdio: "inherit",
});
await import("./notice-delivery.mjs");
await import("./roam-observation.mjs");
await import("./inbox.mjs");
await import("./question-history.mjs");
await import("./destination.mjs");
await import("./role-effort.mjs");
await import("./next-attempt.mjs");
await import("./rebuild.mjs");
const {selectDestination,permitWrite}=await import("../application/repository.mjs");
const rowsRepo=execFileSync("lean",["-DwarningAsError=true","--run","Repository.lean"],{
  cwd:new URL(".",import.meta.url), encoding:"utf8",
}).trim().split("\n");
assert.equal(new Set(rowsRepo).size,28);
for(const row of rowsRepo){
  const [kind,p,r,a,b,c]=row.split(" ");
  if(kind==="select"){
    const select=()=>selectDestination(Number(p)||undefined,Number(r),a==="true");
    if(b==="0")assert.throws(select);else assert.equal(select(),Number(b));
  }else{
    assert.equal(kind,"permit");
    assert.equal(permitWrite(p,r,a==="true",b==="true"),c==="true");
  }
}

const notify = await import("../roam/notify-policy.ts");
const events = execFileSync("lean", ["-DwarningAsError=true","--run","ChatNotification.lean"],{
  cwd:new URL(".",import.meta.url), encoding:"utf8",
}).trim().split("\n");
assert.equal(new Set(events).size,128);
for (const row of events) {
  const [a,b,c,d,e,r,send,tool,stop] = row.split(" ").map(x=>JSON.parse(x));
  assert.equal(notify.eligible(a,b,c,d,e),send);
  assert.equal(notify.permitTool(a,b),tool);
  assert.equal(notify.terminate(r),stop);
}

await import("./windows-build.mjs");
await import("./model-continuation.mjs");
