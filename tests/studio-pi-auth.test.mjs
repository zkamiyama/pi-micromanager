import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { createDurableModels } from "../dist/runtime/durable-runner.js";
import { createPiAuth } from "../studio/pi-auth.mjs";

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "studio-auth-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modelAuthFile = join(root, "auth.json");
  const state = join(root, "state");
  mkdirSync(state, { mode: 0o700 });
  writeFileSync(
    modelAuthFile,
    JSON.stringify({ other: { type: "api_key", key: "do-not-display" } }),
    { mode: 0o600 },
  );
  const config = {
    modelAuthFile,
    state,
    models: ["opencode-go", "openai-codex", "openai", "anthropic", "faux"].map(
      (provider) => ({ provider }),
    ),
  };
  const service = createPiAuth(config, [state]);
  t.after(() => service.close());
  return { config, call: service.execute };
}

test("Only configured providers can save literal keys. A running Durable runtime sees Pi file changes", async (t) => {
  const { config, call } = setup(t);
  const rt = await createDurableModels(config.modelAuthFile);
  await rt.listCredentials();
  const info = await call({ action: "list" });
  assert.equal(info.enabled, true);
  assert.deepEqual(
    info.providers.find((p) => p.provider === "openai-codex"),
    { provider: "openai-codex", apiKey: false, oauth: true, stored: null },
  );
  assert(!JSON.stringify(info).includes("do-not-display"));
  const put = {
    action: "key",
    provider: "opencode-go",
    key: "example-fake-key",
  };
  for (const key of ["!echo foo", "$HOME", "abc${TOKEN}", "abc\n", ""])
    await assert.rejects(call({ ...put, key }), /Pi/);
  for (const provider of ["deepseek", "faux", "openai-codex", "__proto__"])
    await assert.rejects(call({ ...put, provider }), /Pi/);
  assert.deepEqual(await call(put), { state: "saved" });
  await assert.rejects(call(put), /Pi/);
  assert.equal((await rt.getAuth(put.provider)).auth.apiKey, put.key);
  assert.deepEqual(
    await call({ ...put, key: "example-fake-replaced", replace: true }),
    { state: "saved" },
  );
  assert.equal(
    (await rt.getAuth(put.provider)).auth.apiKey,
    "example-fake-replaced",
  );
  const metadata = await call({ action: "list" });
  assert.equal(
    metadata.providers.find((p) => p.provider === put.provider).stored,
    "api_key",
  );
  assert(!JSON.stringify(metadata).includes("example-fake"));
  assert.equal(
    JSON.parse(readFileSync(config.modelAuthFile)).other.key,
    "do-not-display",
  );
});
test("No ambient write and no access after a permission change", async (t) => {
  const { config, call } = setup(t);
  const disabled = createPiAuth({ ...config, modelAuthFile: undefined }, [
    config.state,
  ]);
  assert.equal((await disabled.execute({ action: "list" })).enabled, false);
  await assert.rejects(
    disabled.execute({ action: "key", provider: "openai", key: "fake" }),
    /Pi/,
  );
  chmodSync(config.modelAuthFile, 0o644);
  await assert.rejects(call({ action: "list" }), /Pi/);
});

test("Pi OAuth choice and cancellation through the real SDK before network", async (t) => {
  const { call } = setup(t);
  const { id } = await call({ action: "start", provider: "openai-codex" });
  let view;
  for (let i = 0; i < 100 && !view?.prompt; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    view = await call({ action: "poll", id });
  }
  assert.equal(view.prompt.type, "select");
  assert.ok(view.prompt.options.length);
  await assert.rejects(call({ action: "answer", id, value: "unknown" }), /Pi/);
  await assert.rejects(call({ action: "cancel", id: "wrong" }), /Pi/);
  assert.equal((await call({ action: "cancel", id })).state, "cancelled");
});

test("OAuth carries only transient UI fields, rejects stale sessions and never echoes provider errors", async (t) => {
  const { config } = setup(t);
  let cancelled;
  const fake = {
    getProvider: () => ({ auth: { oauth: { login() {} } } }),
    listCredentials: async () => [],
    async login(provider, type, { notify, prompt, signal }, options) {
      assert.equal(type, "oauth");
      assert.match(options.getDeviceId(), /^[0-9a-f-]{36}$/);
      notify({
        type: "device_code",
        verificationUri: "https://example.org/",
        userCode: "ABCD",
        other: "redacted",
      });
      signal.addEventListener("abort", () => {
        cancelled = true;
      });
      const value = await prompt({
        type: "manual_code",
        message: "Complete sign-in",
      });
      if (value === "fail") throw Error("never disclose");
      return { type: "oauth", access: "hidden-token" };
    },
  };
  const service = createPiAuth(config, [config.state], async () => fake);
  t.after(() => service.close());
  const call = service.execute;
  const start = () => call({ action: "start", provider: "openai" });
  const { id } = await start();
  const poll = () => call({ action: "poll", id });
  const details = await poll();
  assert.equal(details.url, "https://example.org/");
  assert.equal(details.code, "ABCD");
  assert(!JSON.stringify(details).includes("redacted"));
  await assert.rejects(start(), /Pi/);
  await call({ action: "answer", id, value: "sensitive" });
  await setImmediate();
  assert.deepEqual(await poll(), { id, state: "saved" });
  const retry = await start();
  await assert.rejects(poll(), /Pi/);
  await call({ action: "answer", id: retry.id, value: "fail" });
  await setImmediate();
  await assert.rejects(
    call({ action: "poll", id: retry.id }),
    (e) => /Pi/.test(e.message) && !e.message.includes("disclose"),
  );
  await start();
  service.close();
  assert.equal(cancelled, true);
});

test("Cancelling waits for the credential write and excludes another sign-in until settlement", async (t) => {
  const { config } = setup(t);
  let write;
  const service = createPiAuth(config, [config.state], async () => ({
    getProvider: () => ({ auth: { oauth: { login() {} } } }),
    listCredentials: async () => [],
    async login(provider, type, { notify }) {
      notify({
        type: "device_code",
        verificationUri: "https://example.org",
        userCode: "PRIVATE",
      });
      // Pi can finish a storage mutation after it receives the abort signal.
      write = Promise.withResolvers();
      await write.promise;
    },
  }));
  t.after(() => service.close());
  const call = service.execute;
  const start = () => call({ action: "start", provider: "openai" });
  for (const stored of [true, false]) {
    const { id } = await start();
    const cancelling = call({ action: "cancel", id });
    await setImmediate();
    try {
      if (stored) {
        // Let the cancellation RPC return before the storage mutation.
        assert.deepEqual(await cancelling, {
          id,
          state: "pending",
          cancelling: true,
        });
        assert.deepEqual(await call({ action: "poll", id }), {
          id,
          state: "pending",
          cancelling: true,
        });
      }
      await assert.rejects(start(), /Pi/);
    } finally {
      if (stored) write.resolve();
      else write.reject(Error("aborted"));
    }
    const reply = await cancelling;
    assert(!JSON.stringify(reply).includes("PRIVATE"));
    await setImmediate();
    const result = { id, state: stored ? "saved" : "cancelled" };
    assert.deepEqual(await call({ action: "poll", id }), result);
    assert.deepEqual(await call({ action: "cancel", id }), result);
  }
});

test("A fallback answer arriving after the browser callback returns the existing receipt", async (t) => {
  const { config } = setup(t);
  const service = createPiAuth(config, [config.state], async () => ({
    getProvider: () => ({ auth: { oauth: { login() {} } } }),
    listCredentials: async () => [],
    async login() {},
  }));
  t.after(() => service.close());
  const { id } = await service.execute({ action: "start", provider: "openai" });
  await setImmediate();
  assert.deepEqual(
    await service.execute({ action: "answer", value: "unused", id }),
    { id, state: "saved" },
  );
});
