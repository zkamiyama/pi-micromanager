import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai/providers/faux";
import { workspace } from "../studio/workspace.mjs";

const image = {
  type: "image",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

async function setup(t, { separate = false, input = ["text", "image"] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "home-image-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const models = createModels();
  const faux = fauxProvider({
    tokensPerSecond: 100000,
    models: [{ id: "faux-1", input }],
  });
  models.setProvider(faux.provider);
  t.mock.method(ModelRuntime, "create", async () => models);
  const state = join(dir, "state");
  const app = await workspace(
    {
      state,
      projects: {},
      newProjectRoot: join(dir, "projects"),
      models: [{ provider: "faux", model: "faux-1" }],
      defaults: { roles: { home: separate ? { model: 0 } : null } },
    },
    () => {},
  );
  t.after(() => app.close());
  const { routing } = (await app.execute("overview", {})).defaultProfile;
  const plan = (images, route = routing) =>
    app.execute("plan", { text: "Describe the image", images, routing: route });
  const { supported } = await app.execute("plan.images", { routing });
  return { state, faux, plan, supported };
}

for (const separate of [true, false]) {
  test(`Image reaches the current Pi Home call only (separate Planner ${separate})`, async (t) => {
    const { state, faux, plan, supported } = await setup(t, { separate });
    assert.equal(supported, true);
    const seen = [];
    const replies = separate
      ? [{ delegate: true }, { tasks: [] }, { delegate: false }]
      : [{ tasks: [] }, { tasks: [] }];
    faux.setResponses(
      replies.map((reply) => (ctx) => {
        seen.push(ctx.messages);
        return fauxAssistantMessage(
          JSON.stringify({ message: "ok", ...reply }),
        );
      }),
    );
    await plan([image]);
    await plan();
    const [text, attachment] = seen[0].at(-1).content;
    assert.equal(JSON.parse(text.text).input.request, "Describe the image");
    assert.deepEqual(attachment, image);
    assert.equal(seen.length, replies.length);
    assert.ok(!JSON.stringify(seen.slice(1)).includes(image.data));
    const sessions = join(state, "home-sessions");
    assert.ok(readdirSync(sessions).length);
    for (const file of readdirSync(sessions))
      assert.ok(!readFileSync(join(sessions, file)).includes(image.data));
  });
}

test("Invalid or unsupported images never become text-only model calls", async (t) => {
  const { plan, faux, supported } = await setup(t, { input: ["text"] });
  assert.equal(supported, false);
  await assert.rejects(plan([image]), /cannot accept images/);
  await assert.rejects(plan([image], "stale"), /changed/);
  await assert.rejects(plan([image], null), /changed/);
  for (const invalid of [
    [],
    null,
    [image, image],
    [{ ...image, name: "private" }],
    [{ ...image, data: "not base64" }],
    [{ ...image, mimeType: "image/jpeg" }],
    [{ ...image, data: Buffer.alloc(2097153).toString("base64") }],
  ])
    await assert.rejects(plan(invalid), /Attach one/);
  assert.equal(faux.state.callCount, 0);
});
