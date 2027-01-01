import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const result = await build({
	absWorkingDir: dir,
	entryPoints: ["preview.jsx"],
	bundle: true,
	write: false,
	outdir: "out",
	minify: true,
	jsx: "automatic",
	alias: {
		react: resolve(dir, "../../roam/node_modules/react"),
		"react-dom": resolve(dir, "../../roam/node_modules/react-dom"),
	},
	nodePaths: [resolve(dir, "../../roam/node_modules")],
	define: { "process.env.NODE_ENV": '"production"' },
	plugins: [
		{
			name: "preview",
			setup(b) {
				b.onResolve({ filter: /^@earendil-works\/elanor-react$/ }, () => ({
					path: "controls",
					namespace: "preview",
				}));
				b.onLoad({ filter: /.*/, namespace: "preview" }, () => ({
					resolveDir: dir,
					loader: "jsx",
					contents:
						"export const Button=({hierarchy,...props})=><button {...props}/>",
				}));
				b.onLoad({ filter: /voice-config\.ts$/ }, () => ({
					contents: readFileSync(
						resolve(dir, "../../spatial-local/voice-config.ts"),
						"utf8",
					),
				}));
				b.onLoad({ filter: /voice-asset\.ts$/ }, () => ({
					contents:
						'export async function prepareVoice(){return {blob:new Blob([Uint8Array.from(atob(document.getElementById("pack").textContent),c=>c.charCodeAt(0))],{type:"text/javascript"}),files:[]}}',
				}));
			},
		},
	],
});
const get = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
writeFileSync(
	resolve(dir, "../../dist/spatial.html"),
	`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spatial • Pi Micromanager</title><style>
:root{color-scheme:dark;--semantic-color-border-primary:#42746a;--semantic-color-border-secondary:#294042;--semantic-color-background-canvas:#112529;--semantic-color-icon-information:#71efc1;--semantic-color-text-secondary:#adc2c6}body{margin:0;background:#091417;color:#eaf7f5;font:15px/1.65 system-ui}main{max-width:850px;margin:auto;padding:5vh 4vw}h1{font-size:clamp(24px,4vw,36px);margin:8px 0}small,b{color:#77efc3;letter-spacing:.06em}p,span{color:#bed2d4}section{position:relative;z-index:2}.line[data-mm-level]{border-color:#79e3c6;box-shadow:0 0 0 2px #79e3c6}.line[data-mm-level="1"],.line[data-mm-level="2"]{box-shadow:none}section,article{padding:16px;margin:20px 0;border:1px solid #294042;border-radius:16px;background:#112125}button,input{font:inherit;color:inherit;background:#1b3438;border:1px solid #37605d;border-radius:9px;padding:9px 14px;cursor:pointer;accent-color:#6ae6bb}button:hover,button[aria-pressed=true]{background:#28514d}button[data-mm-speech][aria-pressed=true]{background:#78efc6;color:#112529;font-weight:700}.bar,.line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}h2{margin:0 auto 0 0;font-size:18px}.line,.custom{width:100%;box-sizing:border-box;margin-top:10px;text-align:left}.line b{min-width:150px}.line span{flex:1;min-width:180px}.custom{cursor:text;background:#091417}${get(".css")}</style><div id="root"></div><script type="application/octet-stream" id="pack">${readFileSync(resolve(dir, "../../spatial-local/voices.bin"), "base64")}</script><script>${get(".js").replaceAll("</script", "<\\/script")}</script></html>`,
);
