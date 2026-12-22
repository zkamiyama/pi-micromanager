import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { validateModelAuthFile } from "../dist/security/auth-source.js";

// These Pi login flows need extra fields. Keep them in the Pi CLI.
const complexKeys = new Set([
  "cloudflare-workers-ai",
  "cloudflare-ai-gateway",
  "amazon-bedrock",
  "google-vertex",
]);
function requireValid(condition) {
  if (!condition) throw Error("Invalid Pi authentication request");
}

function deviceId(state) {
  const path = join(state, "pi-device-id");
  try {
    writeFileSync(path, randomUUID(), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const id = readFileSync(path, "utf8");
  requireValid(/^[0-9a-f-]{36}$/.test(id));
  return id;
}

function oauthSession(runtime, provider, state) {
  const controller = new AbortController();
  const { signal } = controller;
  const id = randomUUID();
  let view = { id, state: "pending" };
  let respond;
  const finish = (status) => {
    clearTimeout(timer);
    respond = undefined;
    view = { id, state: status };
  };
  const cancel = () => {
    if (view.state === "pending" && !signal.aborted) {
      // Pi can still finish a credential mutation that has already started.
      // Retire the prompt immediately, but keep the slot until Pi settles.
      view = { id, state: "pending", cancelling: true };
      controller.abort();
    }
  };
  const timer = setTimeout(cancel, 10 * 60 * 1000);
  timer.unref();
  const interaction = {
    signal,
    notify(event) {
      signal.throwIfAborted();
      if (!["auth_url", "device_code"].includes(event.type)) return;
      const url = new URL(
        event.type === "auth_url" ? event.url : event.verificationUri,
      );
      requireValid(url.protocol === "https:" && !url.username && !url.password);
      view.url = url.href;
      if (event.type === "device_code") view.code = event.userCode;
    },
    prompt({ signal: local, type, message, options }) {
      const active = local ? AbortSignal.any([local, signal]) : signal;
      active.throwIfAborted();
      requireValid(
        !respond && ["manual_code", "select", "text", "secret"].includes(type),
      );
      view.prompt = { type, message };
      if (type === "select")
        view.prompt.options = options.map(({ id, label }) => ({ id, label }));
      return new Promise((resolve, reject) => {
        const clear = () => {
          active.removeEventListener("abort", abort);
          delete view.prompt;
          respond = undefined;
        };
        const abort = () => {
          clear();
          reject(active.reason);
        };
        active.addEventListener("abort", abort, { once: true });
        respond = (value) => {
          requireValid(typeof value === "string" && value.length <= 8192);
          if (type === "select")
            requireValid(options.some((o) => o.id === value));
          clear();
          resolve(value);
        };
      });
    },
  };
  const settled = runtime
    .login(provider, "oauth", interaction, {
      getDeviceId: () => deviceId(state),
    })
    .then(
      () => finish("saved"),
      () => finish(signal.aborted ? "cancelled" : "failed"),
    );
  return {
    id,
    cancel,
    settled,
    get pending() {
      return view.state === "pending";
    },
    read() {
      requireValid(view.state !== "failed");
      return structuredClone(view);
    },
    answer(value) {
      if (view.state !== "pending" || signal.aborted) return;
      requireValid(respond);
      respond(value);
    },
  };
}

// One login per local owner. Neither credentials nor SDK errors enter MAMC.
export function createPiAuth(
  config,
  excludedRoots,
  createRuntime = (opts) => ModelRuntime.create(opts),
) {
  let session,
    busy = false,
    closed = false;
  async function execute(i) {
    requireValid(!closed && !busy);
    busy = true;
    try {
      if (!config.modelAuthFile) {
        requireValid(i.action === "list");
        return { enabled: false, providers: [] };
      }
      const authPath = validateModelAuthFile(
        config.modelAuthFile,
        excludedRoots,
      );
      if (["answer", "poll", "cancel"].includes(i.action)) {
        requireValid(session && session.id === i.id);
        if (i.action === "answer") session.answer(i.value);
        if (i.action === "cancel") {
          session.cancel();
          // Leave slow writes pollable without blocking other account reads.
          await Promise.race([session.settled, delay(200)]);
        }
        return session.read();
      }
      const runtime = await createRuntime({
        authPath,
        modelsPath: null,
        allowModelNetwork: false,
        refreshOnCreate: false,
      });
      const stored = await runtime.listCredentials();
      const providers = [...new Set(config.models.map((m) => m.provider))].map(
        (provider) => {
          const auth = runtime.getProvider(provider)?.auth;
          const type = stored.find((c) => c.providerId === provider)?.type;
          return {
            provider,
            apiKey: !!auth?.apiKey?.login && !complexKeys.has(provider),
            oauth: !!auth?.oauth?.login,
            stored: ["oauth", "api_key"].includes(type) ? type : null,
          };
        },
      );
      if (i.action === "list") return { enabled: true, providers };
      const method = providers.find((p) => p.provider === i.provider);
      requireValid(
        !closed &&
          !session?.pending &&
          method &&
          (!method.stored || i.replace === true),
      );
      if (i.action === "start") {
        requireValid(method.oauth);
        session = oauthSession(runtime, i.provider, config.state);
        return session.read();
      }
      requireValid(i.action === "key" && method.apiKey);
      // Pi supports shell commands and environment templates. Accept literal keys only.
      requireValid(
        typeof i.key === "string" &&
          /^[!-~]{1,8192}$/.test(i.key) &&
          !i.key.startsWith("!") &&
          !i.key.includes("$"),
      );
      let used = false;
      await runtime.login(i.provider, "api_key", {
        notify() {},
        async prompt({ type }) {
          requireValid(!used && type === "secret");
          used = true;
          return i.key;
        },
      });
      return { state: "saved" };
    } catch {
      // CredentialSynchronizationError can itself contain a credential.
      throw Error(
        "Pi sign-in failed. Check the provider, credentials and private Pi auth file.",
      );
    } finally {
      busy = false;
    }
  }
  return {
    execute,
    close() {
      closed = true;
      session?.cancel();
    },
  };
}
