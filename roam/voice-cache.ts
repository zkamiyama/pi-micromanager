import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { voiceFiles, voiceRelease } from "./voice-files.ts";

type FileSpec = (typeof voiceFiles)[number];
function valid(bytes: Uint8Array, file: FileSpec) {
	return bytes.length === file.size && createHash("sha256").update(bytes).digest("hex") === file.sha;
}
export class VoiceCache {
	private pending = new Map<string, Promise<{ bytes: Uint8Array; source: string }>>();
	private dir: string;
	private download: typeof fetch;
	constructor(root: string, download: typeof fetch = fetch) {
		this.dir = join(root, "micromanager.studio", "voices");
		this.download = download;
	}
	get(name: string) {
		const file = voiceFiles.find((f) => f.name === name);
		if (!file) throw Error("Unknown voice asset");
		const existing = this.pending.get(name);
		if (existing) return existing;
		const promise = this.load(file).finally(() => this.pending.delete(name));
		this.pending.set(name, promise);
		return promise;
	}
	private async load(file: FileSpec) {
		const path = join(this.dir, file.sha);
		try {
			if ((await stat(path)).size === file.size) {
				const bytes = await readFile(path);
				if (valid(bytes, file)) return { bytes, source: "cache" };
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		const url = `https://github.com/zkamiyama/pi-micromanager/releases/download/${voiceRelease}/${file.name}`;
		const answer = await this.download(url, { signal: AbortSignal.timeout(120000), credentials: "omit" });
		if (answer.status !== 200 || !answer.body) throw Error("Voice download unavailable");
		const bytes = new Uint8Array(file.size);
		let used = 0;
		const stream = answer.body.getReader();
		try {
			while (true) {
				const chunk = await stream.read();
				if (chunk.done) break;
				if (used + chunk.value.length > file.size) throw Error("Oversized voice asset");
				bytes.set(chunk.value, used);
				used += chunk.value.length;
			}
		} finally {
			await stream.cancel().catch(() => {});
		}
		if (used !== file.size || !valid(bytes, file)) throw Error("Invalid voice asset");
		const tmp = `${path}.${randomUUID()}.tmp`;
		try {
			await writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
			await rename(tmp, path);
		} finally {
			await rm(tmp, { force: true });
		}
		return { bytes, source: "download" };
	}
}
