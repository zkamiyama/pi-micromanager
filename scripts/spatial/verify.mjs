import { chromium } from "playwright";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_BIN,
});
try {
	const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
	page.on("pageerror", console.error);
	page.on("console", (m) => console.log(m.text().slice(0, 160)));
	await page.context().setOffline(true);
	await page.addInitScript(() => {
		window.tracks = [];
		window.pans = [];
		const panner = AudioContext.prototype.createStereoPanner;
		AudioContext.prototype.createStereoPanner = function () {
			const node = panner.call(this);
			window.pans.push(node);
			return node;
		};
		const orig = AudioContext.prototype.createMediaElementSource;
		AudioContext.prototype.createMediaElementSource = function (audio) {
			const node = orig.call(this, audio),
				meter = this.createAnalyser();
			node.connect(meter);
			window.tracks.push({ audio, meter });
			return node;
		};
	});
	await page.goto(pathToFileURL(process.argv[2]).href);
	page.setDefaultTimeout(6000);
	const press = (name) =>
		page.getByRole("button", { name, exact: true }).first().click();
	await press("読み上げ開始");
	await page.locator('[data-mm-speech][data-state="on"]').waitFor();
	await press("音声設定");
	if (await page.locator("[data-mm-age]").count()) {
		await page.locator("summary").filter({ hasText: "声の年齢感" }).click();
		const sliders = page.locator("[data-mm-age]");
		const values = () =>
			sliders.evaluateAll((x) => x.map((s) => Number(s.value)));
		assert.deepEqual(await values(), [0, 45, 64, 78, 95]);
		await sliders.last().fill("38");
		assert.deepEqual(await values(), [0, 45, 64, 78, 38]);
		await page.getByText("年齢感を初期値に戻す").click();
		assert.deepEqual(await values(), [0, 45, 64, 78, 95]);
		console.log("ages + reset OK");
		await page.locator("summary").filter({ hasText: "声の年齢感" }).click();
	}

	await page.evaluate(() =>
		[...document.querySelectorAll("button")]
			.find((b) => b.textContent === "全員で発話")
			.click(),
	);
	await page.waitForFunction(
		() =>
			tracks.filter(({ meter }) => {
				const a = new Float32Array(2048);
				meter.getFloatTimeDomainData(a);
				return a.some((x) => Math.abs(x) > 0.001);
			}).length >= 5,
	);
	await page.evaluate(() =>
		[...document.querySelectorAll("button")]
			.find((b) => b.textContent === "全員で発話")
			.click(),
	);
	await page.waitForFunction(() =>
		tracks.some((t) => t.audio.playbackRate >= 1.99 && t.audio.preservesPitch),
	);
	console.log("Five non-silent sources; 2x pitch-preserving playback");
	const positions = await page.evaluate(() => pans.map((p) => p.pan.value));
	assert.ok(positions.every((x) => Math.abs(x) <= 0.75));
	assert.ok(Math.max(...positions) > 0 && Math.min(...positions) < 0);
	await page.getByRole("checkbox", { name: "実装" }).uncheck();
	await page.waitForFunction(
		() => tracks.filter((t) => !t.audio.paused).length === 3,
	);
	console.log("Pan and role filter OK", positions);
	await page
		.getByRole("button", { name: "ソロ", exact: true, disabled: false })
		.first()
		.click();
	await page.waitForFunction(
		() => tracks.filter((t) => !t.audio.paused).length === 1,
	);
	await press("全ミュート");
	assert.ok(await page.evaluate(() => tracks.every((t) => t.audio.paused)));
	console.log(
		"Solo, mute OK. Width",
		await page.evaluate(() => document.documentElement.scrollWidth),
	);
} finally {
	await browser.close();
}
