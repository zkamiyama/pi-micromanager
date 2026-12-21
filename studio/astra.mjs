// Pi 1.10 projects only regular text and function calls from Responses. Keep
// video call IDs and encrypted replay items in this invocation, outside Pi's
// persistent transcript. Each continuation still goes through Pi auth and usage.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

export const astra = (provider, id) =>
  ["openai", "openai-codex"].includes(provider) && id === "gpt-6.3-astra";
const ensure = (ok) => {
  if (!ok) throw Error("Invalid Astra media exchange");
};
const isRead = (item) =>
  ["video_metadata_call", "video_read_call"].includes(item.type);
const maxBytes = 24 * 1024 * 1024;

// Never pass an identifier, path, ffmpeg expression or URL from the model
// to a decoder. Only the numeric request and the selected blob cross stdin/argv.
export async function readVideo(bytes, call, signal) {
  const request = { metadata: call.type === "video_metadata_call" };
  if (!request.metadata) {
    const { start_seconds: start, end_seconds: end, modalities, frames } = call;
    ensure(
      Number.isFinite(start) &&
        Number.isFinite(end) &&
        start >= 0 &&
        end > start &&
        end - start <= 30 &&
        end <= 86400,
    );
    ensure(
      Array.isArray(modalities) &&
        modalities.length > 0 &&
        modalities.every((m) => m === "frames" || m === "audio"),
    );
    Object.assign(request, { start, end, audio: modalities.includes("audio") });
    if (modalities.includes("frames")) {
      const { fps, size, crop } = frames ?? {};
      ensure(
        Number.isFinite(fps) &&
          fps > 0 &&
          fps <= 60 &&
          (end - start) * fps <= 32,
      );
      const dimension = (n) => Number.isSafeInteger(n) && n > 0 && n <= 2048;
      ensure(
        dimension(size?.width) &&
          dimension(size.height) &&
          size.width * size.height <= 2097152,
      );
      Object.assign(request, { fps, width: size.width, height: size.height });
      if (crop) {
        const box = [crop.x, crop.y, crop.width, crop.height];
        ensure(
          box.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 32768) &&
            box[2] &&
            box[3],
        );
        request.crop = box;
      }
    }
  }
  const file = fileURLToPath(new URL("read-attachment.py", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = execFile(
      "/usr/bin/python3",
      ["-I", "-B", file, "astra", JSON.stringify(request)],
      {
        cwd: "/",
        env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" },
        timeout: 25000,
        maxBuffer: maxBytes,
        signal,
      },
      (error, text) => {
        if (!error)
          try {
            return resolve(JSON.parse(text));
          } catch {}
        reject(Error("Video read unavailable"));
      },
    );
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  });
}

async function outputItems(response) {
  // SSE events can straddle chunks. Bound the entire copy before parsing.
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    ensure(size <= 8 * 1024 * 1024);
    chunks.push(chunk);
  }
  const committed = [];
  for (const group of Buffer.concat(chunks)
    .toString("utf8")
    .split(/\r?\n\r?\n/)) {
    const data = group
      .split(/\r?\n/)
      .filter((s) => s.startsWith("data:"))
      .map((s) => s.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") continue;
    const event = JSON.parse(data);
    if (event.type === "response.output_item.done") committed.push(event.item);
    if (event.type === "response.completed") {
      const output = event.response.output;
      return output?.length ? output : committed;
    }
  }
  ensure(!committed.some(isRead));
  return [];
}

function buildInput(body, marker, media, videos) {
  ensure(
    body.model === "gpt-6.3-astra" &&
      Array.isArray(body.input) &&
      !body.previous_response_id,
  );
  const input = body.input.slice();
  const user = input.findLast(
    (x) =>
      x.role === "user" &&
      Array.isArray(x.content) &&
      x.content.some((p) => p.type === "input_text" && p.text.includes(marker)),
  );
  ensure(marker && user && user === input.findLast((x) => x.role === "user"));
  const content = [...user.content];
  for (const item of media) {
    if (item.text) {
      content.push({ type: "input_text", text: item.text });
      continue;
    }
    const { mimeType, data } = item.inlineData;
    if (mimeType.startsWith("video/")) {
      const video_id = "clip_" + randomUUID().replaceAll("-", "");
      videos.set(video_id, Buffer.from(data, "base64"));
      content.push({
        type: "input_video_reference",
        execution: "client",
        video_id,
      });
    } else {
      ensure(/^audio\/(wav|mpeg|m4a|webm|ogg)$/.test(mimeType));
      content.push({
        type: "input_audio",
        audio_url:
          "data:" +
          (mimeType === "audio/m4a" ? "audio/mp4" : mimeType) +
          ";base64," +
          data,
      });
    }
  }
  input[input.indexOf(user)] = { ...user, content };
  return input;
}

export function astraRequest(
  runtime,
  key,
  model,
  context,
  options,
  marker,
  media,
  reserve,
) {
  const videos = new Map(),
    seen = new Set();
  const stream =
    key === "streamSimple" ? createAssistantMessageEventStream() : null;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  async function run() {
    let input;
    let remaining = maxBytes;
    for (let round = 0; round < 5; round++) {
      options.signal?.throwIfAborted();
      let captured;
      const request = {
        ...options,
        transport: "sse",
        maxRetries: 0,
        async onPayload(raw, actual) {
          ensure(
            actual.provider === model.provider &&
              actual.id === model.id &&
              actual.api === model.api,
          );
          const body = (await options.onPayload?.(raw, actual)) ?? raw;
          input ??= buildInput(body, marker, media, videos);
          const payload = { ...body, input, store: false };
          if (videos.size) {
            payload.include = [
              ...new Set([
                ...(body.include ?? []),
                "reasoning.encrypted_content",
              ]),
            ];
            payload.parallel_tool_calls = false;
            payload.tools = [
              ...(body.tools ?? []),
              { type: "video_read", execution: "client" },
            ];
          }
          return payload;
        },
        async fetch(url, init) {
          const response = await fetchImpl(url, { ...init, redirect: "error" });
          if (response.ok && videos.size)
            captured = outputItems(response.clone()).catch(() => null);
          return response;
        },
      };
      const result = runtime[key](model, context, request);
      const reply = stream ? await result.result() : await result;
      const output = await captured;
      ensure(
        input &&
          (!videos.size ||
            Array.isArray(output) ||
            reply.stopReason === "error" ||
            reply.stopReason === "aborted"),
      );
      const calls = output?.filter(isRead) ?? [];
      if (!calls.length) {
        if (stream) for await (const event of result) stream.push(event);
        return reply;
      }
      // The outer usage entry covers the final reply. Account separately
      // for each intermediate reply before issuing another provider call.
      reserve()(reply);
      ensure(
        round < 4 &&
          seen.size + calls.length <= 8 &&
          reply.stopReason === "stop",
      );
      ensure(
        !output.some(
          (x) => x.type === "function_call" || x.type === "custom_tool_call",
        ),
      );
      for (const call of calls) {
        ensure(
          (call.execution === "client" ||
            (call.type === "video_read_call" && call.execution == null)) &&
            !call.file_id &&
            videos.has(call.video_id) &&
            typeof call.call_id === "string" &&
            call.call_id &&
            !seen.has(call.call_id) &&
            (call.type === "video_metadata_call" ||
              call.status === "completed"),
        );
        seen.add(call.call_id);
      }
      input = [
        ...input,
        ...output.map((x) => (isRead(x) ? { ...x, execution: "client" } : x)),
      ];
      for (const call of calls) {
        let data;
        try {
          data = await readVideo(
            videos.get(call.video_id),
            call,
            options.signal,
          );
          const bytes = Buffer.byteLength(JSON.stringify(data));
          ensure(bytes <= remaining);
          remaining -= bytes;
        } catch {
          options.signal?.throwIfAborted();
          ensure(call.type === "video_read_call");
          data =
            "Video read unavailable. Try a shorter interval, up to 30 seconds and 32 frames at a smaller resolution.";
        }
        input.push({
          type: call.type + "_output",
          execution: "client",
          call_id: call.call_id,
          ...(call.type === "video_read_call" ? { status: "completed" } : {}),
          output: data,
        });
      }
    }
  }
  if (!stream) return run();
  run().then(
    (reply) => stream.end(reply),
    () => {
      const error = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: options.signal?.aborted ? "aborted" : "error",
        errorMessage: "Astra media request failed",
        timestamp: Date.now(),
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      stream.push({ type: "error", reason: error.stopReason, error });
      stream.end(error);
    },
  );
  return stream;
}
