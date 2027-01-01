import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { VoiceCache } from "../voice-cache.ts";
import { voiceFiles, voiceRelease } from "../voice-files.ts";

test("voice cache only downloads pinned names on demand, shares requests, and allows retries", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "voices-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const file = voiceFiles[2];
	let requests = 0;
	const cache = new VoiceCache(root, async (url, options) => {
		requests++;
		assert.equal(url, `https://github.com/zkamiyama/pi-micromanager/releases/download/${voiceRelease}/${file.name}`);
		assert.equal(options?.credentials, "omit");
		return new Response(null, { status: 503 });
	});
	assert.throws(() => cache.get("../words.tsv"), /Unknown/);
	assert.equal(requests, 0);
	const first = cache.get(file.name);
	assert.equal(first, cache.get(file.name));
	await assert.rejects(first, /unavailable/);
	assert.equal(requests, 1);
	await assert.rejects(cache.get(file.name), /unavailable/);
	assert.equal(requests, 2);
});
test("oversized, truncated and same-size corrupt responses never enter the cache", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "voices-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const file = voiceFiles[2];
	for (const length of [file.size + 1, file.size - 1, file.size]) {
		const cache = new VoiceCache(root, async () => new Response(new Uint8Array(length)));
		await assert.rejects(cache.get(file.name), /Oversized|Invalid/);
		assert.deepEqual(await readdir(join(root, "micromanager.studio", "voices")), []);
	}
});
test("the plugin ships only the runtime and the three pinned data files stay external", async () => {
	const { readFile } = await import("node:fs/promises");
	const runtime = await readFile(new URL("../voice-runtime.bin", import.meta.url));
	assert.ok(runtime.length > 0 && runtime.length < 1500000);
	assert.equal(runtime.includes("chibi-yomi-words"), false);
	assert.equal(new Set(voiceFiles.map((f) => f.sha)).size, 3);
	for (const file of voiceFiles) assert.match(file.sha, /^[0-9a-f]{64}$/);
});
