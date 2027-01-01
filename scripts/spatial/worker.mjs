import { slots } from "../../roam/voice-slots.ts";
import { load } from "chibi-runtime/tts";
import { load as yomi } from "chibi-runtime/yomi";
const bytes = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
let original, model;
let speaker, reader, previous;
async function configure(ages) {
	const key = JSON.stringify(ages);
	if (speaker && previous === key) return;
	model.set(original);
	// Blend the token and frame tables independently for each emotion.
	// Keep an identity contribution from the original slot across the slider.
	if (AGE_ENABLED && ages) {
		for (const offset of [2455744, 3167488]) {
			const src = new Float32Array(original.buffer, offset, 90 * 192);
			const dst = new Float32Array(model.buffer, offset, 90 * 192);
			slots.forEach((id, slot) => {
				if (!Number.isFinite(ages[slot])) return;
				const a = Math.max(0, Math.min(100, ages[slot])) / 50;
				const start = id < 15 ? 0 : 15,
					group = Math.floor((id - start) / 5);
				for (let emotion = 0; emotion < 3; emotion++) {
					const row = (n) =>
						(emotion * 30 +
							start +
							5 * n +
							(((id % 5) + (n - group) * (group + 1) + 15) % 5)) *
						192;
					const me = (id + emotion * 30) * 192;
					const lo = row(a < 1 ? 0 : 1),
						hi = row(a < 1 ? 1 : 2),
						t = a < 1 ? a : a - 1;
					for (let k = 0; k < 192; k++)
						dst[me + k] =
							0.22 * src[me + k] +
							0.78 * ((1 - t) * src[lo + k] + t * src[hi + k]);
				}
			});
		}
	}
	const next = await load(model, { reader });
	speaker?.synthesizer.free();
	speaker = next;
	previous = key;
}
self.onmessage = async ({ data }) => {
	try {
		if (data.init) {
			original = BUNDLED ? bytes(MODEL) : data.files[0];
			model = original.slice();
			reader = await yomi(BUNDLED ? bytes(YOMI) : data.files[1], {
				words: BUNDLED ? WORDS : new TextDecoder().decode(data.files[2]),
			});
			await configure(data.ages);
			postMessage({ ready: true });
			return;
		}
		await configure(data.ages);
		const id = slots[Number(data.voice.slice(1))];
		const mood =
			data.tone ??
			(/失敗しました|不合格です|エラーが発生しました|判定ができませんでした/.test(
				data.text,
			)
				? "l"
				: /(?:完了しました|成功しました|合格しました|すべて通過しました)[。！]?$/.test(
							data.text,
						) && !/不合格/.test(data.text)
					? "h"
					: "");
		const voice = AGE_ENABLED ? "v" + id + mood : data.voice;
		const { audio, sampleRate } = speaker.speak(data.text, {
			voice,
		});
		postMessage({ audio, sampleRate }, [audio.buffer]);
	} catch (error) {
		postMessage({ error: String(error) });
	}
};
