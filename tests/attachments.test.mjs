import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { attachmentStore } from "../studio/attachments.mjs";
import { openStudio } from "../studio/server.mjs";
import { workspace } from "../studio/workspace.mjs";
const file = {
  name: "notes.md",
  data: Buffer.from("テスト資料: version 42").toString("base64"),
};
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "home-file-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    projects: {},
    newProjectRoot: join(dir, "projects"),
    state: join(dir, "state"),
    models: [{ provider: "faux", model: "faux-1" }],
  };
}
test("Saved uploads require owner auth and remain scoped, bounded and removable", async (t) => {
  const config = fixture(t);
  let app = await openStudio(config);
  t.after(() => app.close());
  const post = (op, payload, auth = true) =>
    app.inject({
      method: "POST",
      url: "/api/" + op,
      payload,
      headers: {
        host: app.authority,
        ...(auth ? { authorization: "Bearer " + app.secret } : {}),
      },
    });
  const input = { ...file, project: "" };
  assert.equal((await post("files.put", input, false)).statusCode, 403);
  for (const invalid of [
    { project: "absent" },
    { name: "../notes" },
    { data: "!" },
    { data: "AA==" },
  ]) {
    assert.equal(
      (await post("files.put", { ...input, ...invalid })).statusCode,
      400,
    );
  }
  const { id } = (await post("files.put", input)).json();
  assert.match(id, /^[a-f0-9]{64}$/);
  const larger = {
    project: "",
    name: "test.txt",
    data: Buffer.alloc(280000, 65).toString("base64"),
  };
  assert.equal((await post("files.put", larger)).statusCode, 200);
  assert.equal((await post("plan", larger)).statusCode, 413);
  await app.close();
  app = await openStudio(config);
  const listed = (await post("files.list", { project: "" })).json().files;
  assert.equal(listed.length, 2);
  assert.equal(listed.find((f) => f.id === id).name, file.name);
  assert.ok(!JSON.stringify(listed).includes(file.data));
  assert.equal(
    statSync(join(config.state, "home-files.sqlite")).mode & 0o777,
    0o600,
  );
  assert.equal(
    (await post("files.remove", { project: "", id })).statusCode,
    200,
  );
  assert.equal(
    (await post("plan", { current: "", text: "read", attachments: [id] }))
      .statusCode,
    400,
  );
});
test("Home and Planner receive bounded evidence but attached tasks cannot start automatically", async (t) => {
  const config = fixture(t),
    seen = [];
  config.defaults = { roles: { home: { model: 0 } } };
  const w = await workspace(
    config,
    () => {},
    async (_c, p, tool) => {
      seen.push(p.attachments);
      if (tool?.name === "home_intake")
        return { delegate: true, message: "Delegate" };
      return {
        message: "Review",
        tasks: [
          {
            project: "a",
            goal: "Read docs",
            steps: [
              {
                title: "Review",
                requirements: "version 42",
                constraints: "Local",
                nonGoals: "No push",
                criteria: ["Read", "Check results"],
              },
            ],
          },
        ],
      };
    },
  );
  t.after(() => w.close());
  const { id } = await w.execute("files.put", { ...file, project: "" });
  const result = await w.execute("plan", {
    current: "",
    text: "review",
    autoStart: true,
    attachments: [id],
  });
  assert.equal(result.launch, undefined);
  assert.equal(result.tasks.length, 1);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((f) => f[0].text.includes("version 42")));
  assert.ok(!JSON.stringify(result).includes(file.data));
});
test("Attachment handles cannot cross scopes or recover a removed file", async (t) => {
  const db = attachmentStore(join(fixture(t).state, ".."));
  t.after(() => db.close());
  const { id } = db.put("a", file);
  await assert.rejects(db.read("b", [id]));
  await assert.rejects(db.read("a", [id, id]));
  assert.throws(() => db.remove("b", id));
  assert.ok((await db.read("a", [id])).files[0].text.includes("42"));
  db.remove("a", id);
  await assert.rejects(db.read("a", [id]));
});
test("Native Home passes a real image block to the Pi model without base64 in JSON", async (t) => {
  const config = fixture(t),
    models = createModels(),
    provider = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(provider.provider);
  const original = ModelRuntime.create;
  ModelRuntime.create = async () => models;
  t.after(() => {
    ModelRuntime.create = original;
  });
  let content;
  provider.setResponses([
    (context) => {
      content = context.messages.at(-1).content;
      return fauxAssistantMessage(
        JSON.stringify({ message: "Read", tasks: [] }),
      );
    },
  ]);
  const w = await workspace(config, () => {});
  t.after(() => w.close());
  const { id } = await w.execute("files.put", {
    project: "",
    name: "image.png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  });
  const r = await w.execute("plan", {
    current: "",
    text: "look",
    attachments: [id],
  });
  assert.equal(r.message, "Read");
  assert.equal(content[1].type, "image");
  assert.ok(!content[0].text.includes(content[1].data));
});
test("Excel extraction resolves shared strings and preserves cell addresses", async (t) => {
  const db = attachmentStore(join(fixture(t).state, ".."));
  t.after(() => db.close());
  const x = spawnSync("/usr/bin/python3", [
    "-c",
    `import sys, zipfile
with zipfile.ZipFile(sys.stdout.buffer,"w") as f:
 f.writestr("xl/sharedStrings.xml","<sst><si><t>検証</t></si></sst>")
 f.writestr("xl/worksheets/sheet1.xml",'<worksheet><row><c t="s" r="A1"><v>0</v></c><c r="B1"><v>123</v></c></row></worksheet>')`,
  ]);
  const { id } = db.put("a", {
    name: "data.xlsx",
    data: x.stdout.toString("base64"),
  });
  assert.match((await db.read("a", [id])).files[0].text, /A1=検証\tB1=123/);
});

import { createServer } from "node:http";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
test("Gemini adapter sends original audio and video only on the requested turn", async (t) => {
  const config = fixture(t),
    models = createModels(),
    google = googleProvider();
  models.setProvider(google);
  config.models = [{ provider: "google", model: "gemini-2.5-flash" }];
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    requests.push(JSON.parse(body));
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      "data: " +
        JSON.stringify({
          candidates: [
            {
              index: 0,
              content: {
                role: "model",
                parts: [
                  {
                    text: JSON.stringify({ message: "Test reply", tasks: [] }),
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 10,
            candidatesTokenCount: 5,
            totalTokenCount: 15,
          },
        }) +
        "\n\n",
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  const original = ModelRuntime.create;
  ModelRuntime.create = async () => ({
    getModel: (p, id) => ({ ...models.getModel(p, id), baseUrl }),
    getAuth: models.getAuth.bind(models),
    streamSimple: (model, context, options) =>
      google.streamSimple({ ...model, baseUrl }, context, {
        ...options,
        apiKey: "local-test",
      }),
  });
  t.after(() => {
    ModelRuntime.create = original;
  });
  const w = await workspace(config, () => {});
  t.after(() => w.close());
  const attachments = [];
  for (const name of ["sample.wav", "clip.mp4"]) {
    const { id } = await w.execute("files.put", {
      project: "",
      name,
      data: Buffer.from(name).toString("base64"),
    });
    attachments.push(id);
  }
  const answer = await w.execute("plan", {
    text: "inspect",
    current: "",
    attachments,
    originalMedia: true,
  });
  assert.equal(answer.message, "Test reply");
  const parts = requests[0].contents.at(-1).parts.filter((p) => p.inlineData);
  assert.deepEqual(
    parts.map((p) => p.inlineData.mimeType),
    ["audio/wav", "video/mp4"],
  );
  assert.equal(
    Buffer.from(parts[1].inlineData.data, "base64").toString(),
    "clip.mp4",
  );
  await w.execute("plan", { text: "New question", current: "" });
  assert.ok(!JSON.stringify(requests[1]).includes("inlineData"));
});

import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
test("The Home agent can request a missing attachment range but no path or tool on the next turn", async (t) => {
  const config = fixture(t),
    models = createModels(),
    provider = fauxProvider({ tokensPerSecond: 100000 });
  models.setProvider(provider.provider);
  const old = ModelRuntime.create;
  ModelRuntime.create = async () => models;
  t.after(() => {
    ModelRuntime.create = old;
  });
  const calls = [];
  const finish = () =>
    fauxAssistantMessage(JSON.stringify({ message: "Read", tasks: [] }));
  provider.setResponses([
    (ctx) => {
      calls.push(ctx);
      return fauxAssistantMessage(
        [
          fauxToolCall(
            "inspect_attachment",
            { index: 1, offset: 26000 },
            { id: "read-one" },
          ),
        ],
        { stopReason: "toolUse" },
      );
    },
    (ctx) => {
      calls.push(ctx);
      return finish();
    },
    (ctx) => {
      calls.push(ctx);
      return finish();
    },
  ]);
  const w = await workspace(config, () => {});
  t.after(() => w.close());
  const { id } = await w.execute("files.put", {
    project: "",
    name: "notes.md",
    data: Buffer.from("line ".repeat(5200) + "LAST-SECTION").toString("base64"),
  });
  await w.execute("plan", {
    text: "Inspect the final section",
    current: "",
    attachments: [id],
  });
  assert.ok(!JSON.stringify(calls[0].messages).includes("LAST-SECTION"));
  assert.match(JSON.stringify(calls[1].messages.at(-1)), /LAST-SECTION/);
  await w.execute("plan", { text: "unrelated", current: "" });
  assert.ok(!JSON.stringify(calls[2].messages).includes("LAST-SECTION"));
});
