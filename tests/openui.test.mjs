import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHomeUI, overviewProgram } from "../packages/renderer/openui.js";
import { withHomePresentation } from "../studio/home.mjs";

test("OpenUI uses a static Home component catalog with typed gallery paths", () => {
  const source = `root = Home([
    QCComparison(), ProjectOverview(), ArtifactGallery(["artifacts/音 1.wav", "artifacts/clip.webm"]),
    AgentActivity(), DAGProgress(), CostSummary()
  ])`;
  const views = parseHomeUI(source);
  assert.deepEqual(
    views.map((v) => v.typeName),
    [
      "QCComparison",
      "ProjectOverview",
      "ArtifactGallery",
      "AgentActivity",
      "DAGProgress",
      "CostSummary",
    ],
  );
  assert.deepEqual(views[2].props.paths, [
    "artifacts/音 1.wav",
    "artifacts/clip.webm",
  ]);
  assert.equal(parseHomeUI(overviewProgram).length, 5);
});

test("OpenUI refuses recovered fragments, invented values, executable or unscoped data", () => {
  for (const source of [
    null,
    "",
    "root = Home([])",
    "root=Home([AgentActivity()]",
    overviewProgram + " garbage",
    overviewProgram + '\nx = Query("fetch", {})',
    overviewProgram + "\nroot=Home([CostSummary()])",
    "root = Home([x])\nx=AgentActivity()",
    "root=Home([[[[[[[[]]]]]]]])",
    "(".repeat(5000),
    ...[
      "ProjectOverview(99)",
      'DAGProgress("other")',
      "Home([])",
      "ProjectOverview(), ProjectOverview()",
      "Unknown()",
      "constructor()",
      "ArtifactGallery([])",
      "ArtifactGallery($paths)",
      'ArtifactGallery(["artifacts/../x.png"])',
      'ArtifactGallery(["https://example.org/a.mp4"])',
      'ArtifactGallery(["artifacts/a.png","artifacts/a.png"])',
      'ArtifactGallery(["artifacts/a.png", "artifacts/b.svg"])',
      'Button("allow", @Run(x))',
      "QCComparison(),",
      "ProjectOverview() // foo",
    ].map((call) => "root = Home([" + call + "])"),
  ])
    assert.equal(parseHomeUI(source), undefined, String(source).slice(0, 100));
});

test("Home teaches the installed OpenUI syntax within the existing message", () => {
  const prompt = withHomePresentation("Original instructions.");
  assert.ok(prompt.startsWith("Original instructions."));
  const example = prompt.match(/```openui\n([^\n]+)\n```/);
  assert.ok(example && parseHomeUI(example[1]));
  for (const view of parseHomeUI(overviewProgram))
    assert.ok(prompt.includes(view.typeName + "()"));
  assert.match(prompt, /ArtifactGallery/);
});
