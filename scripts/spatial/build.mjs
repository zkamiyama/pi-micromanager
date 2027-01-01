// With no argument, build only the model-free runtime for the standard plugin.
// npm ci && node build.mjs /path/to/private/models
// Keep the private voice pack out of the source tree and release archives.
import { createHash } from "node:crypto";
import { build } from "esbuild";
import {
	readFileSync,
	writeFileSync,
	cpSync,
	mkdirSync,
	readdirSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const input = process.argv[2] && resolve(process.argv[2]);
process.chdir(dirname(fileURLToPath(import.meta.url)));
const read = (file, encoding = "utf8") => readFileSync(file, encoding);
const out = "../../spatial-local";
const runtime = "node_modules/chibi-runtime";
// Only this exact model has the embedding layout and speaker order used by the age controls.
const ageEnabled =
	!input ||
	createHash("sha256")
		.update(read(join(input, "q4.gguf"), null))
		.digest("hex") ===
		"e41ddf42c5b166d996fb05e1a4f6873516d4c15e485898f061bacd52eab8f2b6";
const bundle = await build({
	absWorkingDir: process.cwd(),
	entryPoints: ["worker.mjs"],
	bundle: true,
	format: "iife",
	minify: true,
	write: false,
	define: {
		AGE_ENABLED: JSON.stringify(ageEnabled),
		BUNDLED: JSON.stringify(!!input),
		"import.meta.url": '"file:///"',
		...(input
			? {
					MODEL: JSON.stringify(read(join(input, "q4.gguf"), "base64")),
					YOMI: JSON.stringify(read(join(input, "yomi.gguf"), "base64")),
					WORDS: JSON.stringify(read(join(input, "words.tsv"))),
				}
			: {}),
	},
	plugins: [
		{
			name: "offline",
			setup(b) {
				b.onLoad({ filter: /js\/(tts|yomi)\.mjs$/ }, ({ path }) => ({
					contents: read(path).replace(
						/new URL\("\.\.\/dist\/([^"]+)", import.meta.url\)/g,
						(_, file) =>
							'Uint8Array.from(atob("' +
							read(join(runtime, "dist", file), "base64") +
							'"),c=>c.charCodeAt(0))',
					),
				}));
			},
		},
	],
});
if (!input) {
	writeFileSync("../../roam/voice-runtime.bin", bundle.outputFiles[0].contents);
	writeFileSync("../../roam/chibi-LICENSE", read(runtime + "/LICENSE"));
	process.exit(0);
}
mkdirSync(out, { recursive: true });
for (const name of readdirSync("../../roam"))
	if (/\.(ts|tsx|css|json|md)$/.test(name))
		cpSync("../../roam/" + name, join(out, name));
cpSync(runtime + "/LICENSE", out + "/chibi-LICENSE");
writeFileSync(out + "/voices.bin", bundle.outputFiles[0].contents);
writeFileSync(
	out + "/voice-asset.ts",
	'import url from "./voices.bin?url"; export async function prepareVoice(signal: AbortSignal,_progress:(done:number)=>void,_address?:(name:string)=>Promise<string>){return {blob:new Blob([await (await fetch(url,{signal})).arrayBuffer()],{type:"text/javascript"}),files:[]};}\n',
);
writeFileSync(
	out + "/voice-config.ts",
	`export const spatialEnabled = true;\nexport const ageEnabled = ${ageEnabled};\n`,
);
