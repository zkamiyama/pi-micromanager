// Screenshot-only helpers. Keep CI's usual geometry checks at device scale 1.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function captureSize(browser, viewport) {
	await browser.size(viewport);
	if (process.env.MM_ROAM_SHOTS || process.env.MM_ROAM_FRAMES)
		await browser.call("Emulation.setDeviceMetricsOverride", {
			width: viewport.width,
			height: viewport.height,
			mobile: viewport.phone,
			deviceScaleFactor: 2,
		});
}

export async function verifyJapaneseFont(browser) {
	// Check actual glyph rendering, since document.fonts.check can pass on a fallback.
	await browser.evaluate(`(() => {
		const e = [...document.querySelectorAll("body *")].find(e =>
			e.children.length === 0 && /[ぁ-ゖァ-ヺ一-龯]/.test(e.textContent) && e.getBoundingClientRect().width > 0);
		if (!e) throw Error("No visible Japanese text for font verification");
		e.setAttribute("data-mm-font-probe", "");
	})()`);
	await browser.call("DOM.enable", {});
	await browser.call("CSS.enable", {});
	try {
		const { root } = await browser.call("DOM.getDocument", {});
		const { nodeId } = await browser.call("DOM.querySelector", {
			nodeId: root.nodeId,
			selector: "[data-mm-font-probe]",
		});
		const { fonts } = await browser.call("CSS.getPlatformFontsForNode", { nodeId });
		assert.ok(
			fonts.some((f) => /Noto Sans (?:CJK )?JP/.test(f.familyName) && f.glyphCount),
			JSON.stringify(fonts),
		);
		console.log("Japanese capture fonts:", fonts.map((f) => f.familyName).join(", "));
	} finally {
		await browser.evaluate('document.querySelector("[data-mm-font-probe]")?.removeAttribute("data-mm-font-probe")');
	}
}

export async function recordFrames(browser) {
	const directory = process.env.MM_ROAM_FRAMES;
	if (!directory) return async () => {};
	let running = true;
	const start = Date.now();
	const recording = (async () => {
		while (running) {
			const at = Date.now();
			await browser.screenshot(join(directory, `${String(at - start).padStart(8, "0")}.png`));
			await delay(Math.max(1, 48 - (Date.now() - at)));
		}
	})();
	await delay(1000);
	return async () => {
		await delay(1000);
		running = false;
		await recording;
	};
}
