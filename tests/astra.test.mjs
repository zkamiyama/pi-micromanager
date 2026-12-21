import test from "node:test";
import assert from "node:assert/strict";
import { createModels } from "@earendil-works/pi-ai/models";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { zstdDecompressSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { workspace } from "../studio/workspace.mjs";
import { astraRequest, readVideo } from "../studio/astra.mjs";

const response = (item) => {
  const msg = item.type === "message";
  const events = [
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, content: [], status: "in_progress" },
    },
    ...(msg
      ? [
          {
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: item.content[0].text,
          },
        ]
      : []),
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id: "resp_test",
        status: "completed",
        output: [item],
        usage: { input_tokens: 123, output_tokens: 10, total_tokens: 133 },
      },
    },
  ];
  return new Response(
    events
      .map(
        (x) =>
          "event: " + x.type + "\r\ndata: " + JSON.stringify(x) + "\r\n\r\n",
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
};

const read = {
  type: "video_read_call",
  call_id: "call_segment",
  id: "vrc_segment",
  status: "completed",
  start_seconds: 1,
  end_seconds: 2,
  modalities: ["audio", "frames"],
  frames: {
    fps: 2,
    size: { width: 80, height: 60 },
    crop: { x: 0, y: 0, width: 80, height: 60 },
  },
  compression: 0.05,
};
function media(dir) {
  const file = join(dir, "clip.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=duration=3:size=160x120:rate=20",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=3",
    "-c:v",
    "mpeg4",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    file,
  ]);
  return readFileSync(file);
}
for (const provider of ["openai", "openai-codex"])
  test(
    provider +
      " Astra sends audio, serves local video calls and keeps the next turn clean",
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "astra-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const state = join(dir, "state");
      const config = {
        models: [{ provider, model: "gpt-6.3-astra" }],
        projects: {},
        newProjectRoot: join(dir, "projects"),
        state,
      };
      const models = createModels(),
        adapter =
          provider === "openai" ? openaiProvider() : openaiCodexProvider();
      models.setProvider(adapter);
      const requests = [];
      let video_id;
      const fake = async (_url, init) => {
        const body = JSON.parse(
          typeof init.body === "string"
            ? init.body
            : zstdDecompressSync(init.body).toString(),
        );
        requests.push(body);
        if (requests.length === 1) {
          video_id = body.input
            .flatMap((i) => i.content ?? [])
            .find((c) => c.type === "input_video_reference")?.video_id;
          return response({
            type: "video_metadata_call",
            id: "vmc_1",
            execution: "client",
            call_id: "call_metadata",
            video_id,
          });
        }
        if (requests.length === 2) return response({ ...read, video_id });
        return response({
          type: "message",
          id: "msg_result",
          role: "assistant",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ message: "Answer", tasks: [] }),
              annotations: [],
            },
          ],
        });
      };
      const old = ModelRuntime.create;
      const apiKey =
        "local." +
        Buffer.from(
          JSON.stringify({
            "https://api.openai.com/auth": { chatgpt_account_id: "test" },
          }),
        ).toString("base64") +
        ".fixture";
      ModelRuntime.create = async () => ({
        getModel: (p, id) => ({
          ...models.getModel(p, id),
          baseUrl: "http://127.0.0.1:1/v1",
        }),
        getAuth: models.getAuth.bind(models),
        streamSimple: (model, ctx, opts) =>
          adapter.streamSimple(model, ctx, {
            ...opts,
            apiKey,
            fetch: opts.fetch ?? fake,
          }),
      });
      const prior = globalThis.fetch;
      globalThis.fetch = fake;
      t.after(() => {
        ModelRuntime.create = old;
        globalThis.fetch = prior;
      });
      const w = await workspace(config, () => {});
      t.after(() => w.close());
      const clip = media(dir);
      const wav = execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=0.1",
        "-f",
        "wav",
        "pipe:1",
      ]);
      const ids = [];
      for (const [name, bytes] of [
        ["tone.wav", wav],
        ["video.mp4", clip],
      ])
        ids.push(
          (
            await w.execute("files.put", {
              project: "",
              name,
              data: bytes.toString("base64"),
            })
          ).id,
        );
      const answer = await w.execute("plan", {
        current: "",
        text: "Inspect",
        attachments: ids,
        originalMedia: true,
      });
      assert.equal(answer.message, "Answer");
      assert.equal(requests.length, 3);
      assert.ok(video_id);
      assert.equal(requests[0].store, false);
      assert.ok(
        requests[0].tools.some(
          (x) => x.type === "video_read" && x.execution === "client",
        ),
      );
      assert.equal(
        requests[0].input
          .flatMap((i) => i.content ?? [])
          .find((c) => c.type === "input_audio").audio_url,
        "data:audio/wav;base64," + wav.toString("base64"),
      );
      assert.ok(!JSON.stringify(requests).includes(clip.toString("base64")));
      const meta = requests[1].input.at(-1);
      assert.equal(meta.type, "video_metadata_call_output");
      assert.equal(meta.output.width, 160);
      assert.equal(meta.output.has_audio, true);
      assert.equal(meta.call_id, "call_metadata");
      const result = requests[2].input.at(-1);
      assert.equal(result.call_id, read.call_id);
      assert.equal(requests[2].input.at(-2).compression, read.compression);
      assert.equal(requests[2].input.at(-2).execution, "client");
      assert.deepEqual(
        result.output.frames.map((x) => x.timestamp_seconds),
        [1, 1.5],
      );
      assert.match(
        result.output.audio.audio_url,
        /^data:audio\/wav;base64,UklGR/,
      );
      const db = new DatabaseSync(join(state, "planner-usage.sqlite"), {
        readOnly: true,
      });
      try {
        assert.equal(
          db.prepare("SELECT count(input) AS n FROM model_usage").get().n,
          3,
        );
      } finally {
        db.close();
      }
      await w.execute("plan", { current: "", text: "Other request" });
      assert.doesNotMatch(
        JSON.stringify(requests[3]),
        /audio_url|input_video_reference|video_read_call_output/,
      );
    },
  );
test("Astra refuses unsafe or excessive ranges before decoding", async () => {
  for (const bad of [
    { start_seconds: -1 },
    { end_seconds: 90 },
    { frames: { fps: 10000 } },
    { frames: { ...read.frames, crop: { x: -1 } } },
    { modalities: ["path"] },
  ])
    await assert.rejects(
      readVideo(Buffer.alloc(0), { ...read, ...bad }),
      /Invalid Astra/,
    );
});

test("Astra rejects video IDs from another request before decoding", async () => {
  const model = {
    provider: "openai",
    id: "gpt-6.3-astra",
    api: "openai-responses",
  };
  let requests = 0;
  const runtime = {
    async completeSimple(m, ctx, options) {
      await options.onPayload(
        {
          model: m.id,
          input: [
            { role: "user", content: [{ type: "input_text", text: "marker" }] },
          ],
        },
        m,
      );
      await options.fetch("https://invalid.test", {});
      return { stopReason: "stop" };
    },
  };
  await assert.rejects(
    astraRequest(
      runtime,
      "completeSimple",
      model,
      {},
      {
        fetch: async () => {
          requests++;
          return response({ ...read, video_id: "foreign" });
        },
      },
      "marker",
      [{ inlineData: { mimeType: "video/mp4", data: "AA==" } }],
      () => () => {},
    ),
    /Invalid Astra/,
  );
  assert.equal(requests, 1);
});
