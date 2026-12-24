import { voiceAsset } from "./voice-asset.ts";

function wave(samples: Float32Array, rate: number) {
	const bytes = new ArrayBuffer(44 + samples.length * 2);
	const data = new DataView(bytes);
	const u32 = (offset: number, n: number) => data.setUint32(offset, n, true);
	const u16 = (offset: number, n: number) => data.setUint16(offset, n, true);
	const tag = (offset: number, value: string) => new Uint8Array(bytes).set(new TextEncoder().encode(value), offset);
	tag(0, "RIFF");
	tag(8, "WAVEfmt ");
	tag(36, "data");
	u32(4, bytes.byteLength - 8);
	u32(16, 16);
	u16(20, 1);
	u16(22, 1);
	u32(24, rate);
	u32(28, rate * 2);
	u16(32, 2);
	u16(34, 16);
	u32(40, bytes.byteLength - 44);
	for (let i = 0; i < samples.length; i++)
		data.setInt16(44 + i * 2, Math.round(32767 * Math.max(-1, Math.min(1, samples[i] ?? 0))), true);
	return new Blob([bytes], { type: "audio/wav" });
}

type Line = { text: string; voice: string; pan: number };
type Channel = {
	key: string;
	queue: Line[];
	audio: HTMLAudioElement;
	source: MediaElementAudioSourceNode;
	pan: StereoPannerNode;
	busy: boolean;
	url?: string;
};
type Slot = { worker: Worker; ready: boolean; channel?: Channel };
export class Mixer {
	private context = new AudioContext();
	private gain = this.context.createGain();
	private channels = new Map<string, Channel>();
	private slots: Slot[] = [];
	private abort = new AbortController();
	private url = "";
	private timer = 0;
	private update: (playing: string[], waiting: number) => void;
	private failed: () => void;
	constructor(update: (playing: string[], waiting: number) => void, failed: () => void) {
		this.update = update;
		this.failed = failed;
		const compressor = this.context.createDynamicsCompressor();
		this.gain.connect(compressor).connect(this.context.destination);
	}
	volume(v: number) {
		this.gain.gain.setTargetAtTime(v, this.context.currentTime, 0.02);
	}
	async start() {
		const { signal } = this.abort;
		await this.context.resume();
		const response = await fetch(voiceAsset, { signal });
		if (!response.ok) throw Error("Voice pack unavailable");
		const blob = new Blob([await response.arrayBuffer()], { type: "text/javascript" });
		if (signal.aborted) return;
		this.url = URL.createObjectURL(blob);
		await this.spawn();
		if (signal.aborted) return;
		this.timer = window.setInterval(() => {
			for (const c of this.channels.values()) {
				const target = c.queue.length ? 1.2 : 1;
				const rate = c.audio.playbackRate;
				if (c.url && rate !== target)
					c.audio.playbackRate = rate + Math.sign(target - rate) * Math.min(0.04, Math.abs(target - rate));
			}
		}, 100);
	}
	private spawn() {
		return new Promise<void>((resolve, reject) => {
			const worker = new Worker(this.url);
			const slot: Slot = { worker, ready: false };
			this.slots.push(slot);
			const timeout = window.setTimeout(() => reject(Error("Voice startup timeout")), 15000);
			this.abort.signal.addEventListener(
				"abort",
				() => {
					clearTimeout(timeout);
					resolve();
				},
				{ once: true },
			);
			worker.onerror = () => {
				clearTimeout(timeout);
				this.failed();
				reject(Error("Voice worker failed"));
			};
			worker.onmessage = ({ data }) => {
				if (this.abort.signal.aborted) return;
				if (data.ready) {
					clearTimeout(timeout);
					slot.ready = true;
					resolve();
				} else if (data.error || !data.audio?.length) {
					clearTimeout(timeout);
					this.failed();
					reject(Error("Speech unavailable"));
					return;
				} else {
					const channel = slot.channel;
					slot.channel = undefined;
					if (channel && this.channels.get(channel.key) === channel) {
						channel.url = URL.createObjectURL(wave(data.audio, data.sampleRate));
						channel.audio.src = channel.url;
						channel.audio.playbackRate = channel.queue.length ? 1.2 : 1;
						channel.audio.play().catch(() => {
							if (this.channels.get(channel.key) === channel) this.failed();
						});
					}
				}
				this.pump();
			};
			worker.postMessage({ init: true });
		});
	}
	say(key: string, line: Line) {
		if (this.abort.signal.aborted) return;
		let c = this.channels.get(key);
		if (!c) {
			const audio = new Audio();
			audio.preservesPitch = true;
			const pan = this.context.createStereoPanner();
			pan.pan.value = line.pan;
			const source = this.context.createMediaElementSource(audio);
			source.connect(pan).connect(this.gain);
			const channel: Channel = { key, queue: [], audio, source, pan, busy: false };
			c = channel;
			this.channels.set(key, c);
			audio.onended = () => {
				if (channel.url) URL.revokeObjectURL(channel.url);
				channel.url = undefined;
				channel.busy = false;
				if (!channel.queue.length) this.stop(key);
				this.pump();
			};
			audio.onerror = () => this.failed();
		}
		if (c.queue.length >= 64) {
			this.failed();
			return;
		}
		c.queue.push(line);
		this.pump();
	}
	pending(key: string) {
		return this.channels.has(key);
	}
	private pump() {
		// A new reviewer shares the same stereo position. Wait for the previous speaker.
		const lanes = new Set<string>();
		for (const c of this.channels.values()) {
			const lane = c.key.split("/")[0];
			if (lanes.has(lane)) continue;
			lanes.add(lane);
			if (c.busy || !c.queue.length) continue;
			const slot = this.slots.find((s) => s.ready && !s.channel);
			if (!slot) {
				if (this.slots.length === 1 && this.slots[0]?.channel && navigator.hardwareConcurrency >= 4)
					void this.spawn().catch(this.failed);
				break;
			}
			slot.channel = c;
			c.busy = true;
			slot.worker.postMessage(c.queue.shift());
		}
		const all = [...this.channels.values()];
		this.update(
			all.filter((c) => c.url).map((c) => c.key),
			all.reduce((sum, c) => sum + c.queue.length, 0),
		);
	}
	stop(key: string) {
		const c = this.channels.get(key);
		if (!c) return;
		this.channels.delete(key);
		c.audio.onended = null;
		c.audio.onerror = null;
		c.audio.pause();
		c.source.disconnect();
		c.pan.disconnect();
		if (c.url) URL.revokeObjectURL(c.url);
		if (!this.abort.signal.aborted) this.pump();
	}
	close() {
		this.abort.abort();
		clearInterval(this.timer);
		for (const s of this.slots) s.worker.terminate();
		for (const key of this.channels.keys()) this.stop(key);
		if (this.url) URL.revokeObjectURL(this.url);
		void this.context.close();
	}
}
