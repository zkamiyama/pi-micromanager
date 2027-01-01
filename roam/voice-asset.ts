import { voiceFiles } from "./voice-files.ts";
import runtime from "./voice-runtime.bin?url";
export async function prepareVoice(
	signal: AbortSignal,
	progress: (done: number) => void,
	address?: (name: string) => Promise<string>,
) {
	if (!address) throw Error("Voice access unavailable");
	const script = await fetch(runtime, { signal });
	if (!script.ok) throw Error("Voice runtime unavailable");
	const blob = new Blob([await script.arrayBuffer()], { type: "text/javascript" });
	const files: Uint8Array[] = [];
	for (const file of voiceFiles) {
		signal.throwIfAborted();
		const path = await address(file.name);
		if (!path.startsWith("/") || new URL(path, location.href).origin !== location.origin)
			throw Error("Invalid address");
		const response = await fetch(path, {
			redirect: "error",
			signal,
			credentials: "same-origin",
		});
		if (!response.ok) throw Error("Voice pack unavailable");
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.length !== file.size) throw Error("Incomplete voice pack");
		files.push(bytes);
		progress(files.length);
	}
	return { blob, files };
}
