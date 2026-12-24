import { load } from "chibi-runtime/tts";
import { load as yomi } from "chibi-runtime/yomi";
const bytes = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
let speaker;
self.onmessage = async ({ data }) => {
	try {
		if (data.init) {
			const reader = await yomi(bytes(YOMI), { words: WORDS });
			speaker = await load(bytes(MODEL), { reader });
			postMessage({ ready: true });
			return;
		}
		const { audio, sampleRate } = speaker.speak(data.text, {
			voice: data.voice,
		});
		postMessage({ audio, sampleRate }, [audio.buffer]);
	} catch (error) {
		postMessage({ error: String(error) });
	}
};
