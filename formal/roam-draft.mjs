// Use the exact keys and transitions used by the React controls. Cold page
// loads and the per-person storage boundary are checked in reload.test.tsx.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { goalPart, homePart, retireWords, reviseWords } from "../roam/draft-state.ts";
const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "RoamDraft.lean"], {
  cwd: new URL(".", import.meta.url), encoding: "utf8",
}).trim().split("\n");
const address = i => {
  const at = (bit, label) => i & (1 << bit) ? label + "|other" : label;
  return goalPart(at(0,"studio"), at(1,"project"), i & 32 ? undefined : {
    workspace: at(2,"workspace"), session: at(3,"session"), conversation: at(4,"chat")
  });
};
const post = i => homePart(i & 1 ? "answer" : "discussion",
  ...["instance","project","workflow","binding","question","planner"].map(
    (field,b) => i & (2 << b) ? field + "|other" : field
  ));
assert.notEqual(goalPart("a|b","c"), goalPart("a","b|c"));
assert.notEqual(address(0),post(0));
const seen = new Set();
const words = ["","日本語\n ","new draft"];
for (const line of rows) {
  const [kind,a,b,c,d,e,f,g] = line.split(" ");
  const key = [kind,a,...(kind === "retire" ? [b,c] : [])].join("-");
  assert(!seen.has(key),line);
  seen.add(key);
  if (kind !== "retire") {
    assert(["home","goal"].includes(kind));
    const part = kind === "goal" ? address : post;
    assert.equal(part(+a) === part(0),b === "true",line);
    continue;
  }
  const store = new Map([[address(0),words[a]],[address(1),words[2]]]);
  const handle = {
    read: () => store.get(address(0)) ?? "",
    remove: () => store.delete(address(0)),
    set: v => !!store.set(address(0),v),
  };
  assert.equal(retireWords(handle,words[b]),d === "true",line);
  assert.equal(handle.read(),words[e],line);
  assert.equal(store.get(address(1)),words[f],line);
  assert(!retireWords(handle,words[b]),line);
  handle.set(words[a]);
  reviseWords(handle,"id",c === "true" ? "id" : "another",words[b]);
  assert.equal(handle.read(),words[g],line);
}
assert.equal(seen.size,210);
console.log(seen.size,"Lean / Roam draft scope and submission cases passed");
