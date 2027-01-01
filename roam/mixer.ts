import { prepareVoice } from "./voice-asset.ts";

const maxRate = 2;
// Count queue and synthesis time even when the current line is the last one.
// A fresh, isolated line starts naturally. Long speech builds pressure more slowly.
export function catchUpRate(waitMs: number, elapsedMs: number, queued: boolean) {
	if (queued || waitMs >= 900) return maxRate;
	const pressure = waitMs + Math.max(0, elapsedMs - 1200) * 0.45;
	return 1.2 + 0.8 * Math.min(1, Math.max(0, (pressure - 150) / 750));
}
export function nextRate(rate: number, target: number) {
	return rate + Math.sign(target - rate) * Math.min(0.16, Math.abs(target - rate));
}
// Always use the full pause reduction before encoding. Only splice inside
// sustained near-silence, leaving both sides of each speech boundary intact.
export function compactPauses(samples: Float32Array, rate: number) {
	const frame = Math.max(1, Math.round(rate / 100));
	const fade = Math.max(1, Math.round(rate * 0.005));
	let start = 0,
		read = 0,
		write = 0;
	let out: Float32Array | undefined;
	function finish(end: number) {
		const length = end - start;
		const edge = start === 0 || end === samples.length;
		if (length < rate * (edge ? 0.11 : 0.21) || length === samples.length) return;
		const cut = Math.floor(length - rate * (edge ? 0.08 : 0.18));
		if (cut < fade) return;
		const seam = start + Math.floor((length - cut - fade) / 2);
		out ??= new Float32Array(samples.length);
		out.set(samples.subarray(read, seam), write);
		write += seam - read;
		for (let j = 0; j < fade; j++) {
			const t = (j + 1) / (fade + 1);
			out[write++] = (samples[seam + j] ?? 0) * (1 - t) + (samples[seam + cut + j] ?? 0) * t;
		}
		read = seam + cut + fade;
	}
	for (let i = 0; i < samples.length; i += frame) {
		const end = Math.min(i + frame, samples.length);
		let power = 0;
		for (let j = i; j < end; j++) {
			const v = samples[j] ?? 0;
			if (Math.abs(v) > 0.006) {
				power = Infinity;
				break;
			}
			power += v * v;
		}
		if (power > 0.002 ** 2 * (end - i)) {
			finish(i);
			start = end;
		}
	}
	finish(samples.length);
	if (!out) return samples;
	out.set(samples.subarray(read), write);
	return out.subarray(0, write + samples.length - read);
}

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
	// Reuse the PCM pass for a 50 ms RMS envelope; no audio polling or FFT.
	const stride = Math.round(rate / 20);
	const levels = new Uint8Array(Math.ceil(samples.length / stride));
	let energy = 0,
		n = 0,
		bin = 0;
	for (let i = 0; i < samples.length; i++) {
		const v = Math.max(-1, Math.min(1, samples[i] ?? 0));
		data.setInt16(44 + i * 2, Math.round(32767 * v), true);
		energy += v * v;
		if (++n === stride || i + 1 === samples.length) {
			levels[bin++] = Math.min(5, Math.round(Math.sqrt(energy / n) * 24));
			energy = 0;
			n = 0;
		}
	}
	return { blob: new Blob([bytes], { type: "audio/wav" }), levels };
}

type Line = { text: string; voice: string; pan: number };
type Report = {
	guard?: (() => Promise<boolean>) | undefined;
	important: boolean;
	parts: Line[];
	queuedAt: number;
	started: boolean;
};
// Include earlier runs on this node but never touch a parallel node.
export function supersedeWaiting<T extends { lane: string; queue: { started: boolean; important?: boolean }[] }>(
	channels: Iterable<T>,
	lane: string,
) {
	const peers = [...channels].filter((peer) => peer.lane === lane);
	if (!peers.some((peer) => peer.queue.some((message) => !message.important && !message.started))) return [];
	for (const peer of peers) peer.queue = peer.queue.filter((message) => message.important);
	return peers;
}
type Channel = {
	key: string;
	lane: string;
	levels?: Uint8Array;
	queue: Report[];
	queuedAt: number;
	startedAt: number;
	audio: HTMLAudioElement;
	source: MediaElementAudioSourceNode;
	pan: StereoPannerNode;
	busy: boolean;
	url?: string;
};
type Slot = { worker: Worker; guard?: (() => Promise<boolean>) | undefined; ready: boolean; channel?: Channel };
export class Mixer {
	ages: number[] = [];
	private context = new AudioContext();
	private gain = this.context.createGain();
	private channels = new Map<string, Channel>();
	private slots: Slot[] = [];
	private abort = new AbortController();
	private url = "";
	private timer = 0;
	private targets = new Map<string, HTMLElement>();
	private root?: HTMLElement;
	attach(root: HTMLElement | undefined) {
		this.root = root;
	}
	private paint(lane: string, level: number) {
		let node = this.targets.get(lane);
		if (!node?.isConnected) {
			if (!level) return;
			node = this.root?.querySelector<HTMLElement>(`[data-mm-step="${CSS.escape(lane)}"]`) ?? undefined;
			if (!node) return;
			this.targets.set(lane, node);
		}
		if (!level) {
			node.removeAttribute("data-mm-level");
			this.targets.delete(lane);
		} else if (node.dataset.mmLevel !== String(level)) node.dataset.mmLevel = String(level);
	}
	private target(c: Channel) {
		for (const other of this.channels.values()) {
			if (other.lane === c.lane && other.queue.length) return catchUpRate(0, 0, true);
		}
		return catchUpRate(c.startedAt - c.queuedAt, performance.now() - c.startedAt, false);
	}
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
	private files: Uint8Array[] = [];
	async start(progress: (done: number) => void = () => {}, address?: (name: string) => Promise<string>) {
		const { signal } = this.abort;
		await this.context.resume();
		const { blob, files } = await prepareVoice(signal, progress, address);
		this.files = files;
		if (signal.aborted) return;
		this.url = URL.createObjectURL(blob);
		await this.spawn();
		if (signal.aborted) return;
	}
	private tick = () => {
		for (const c of this.channels.values()) {
			if (!c.url) continue;
			const rate = c.audio.playbackRate,
				target = this.target(c);
			if (rate !== target) c.audio.playbackRate = nextRate(rate, target);
			if (!document.hidden) {
				const frame = Math.floor(c.audio.currentTime * 20);
				const value = Math.max(c.levels?.[frame] ?? 0, c.levels?.[frame - 1] ?? 0);
				this.paint(c.lane, this.gain.gain.value > 0.001 ? value : 0);
			}
		}
	};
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
			worker.onmessage = async ({ data }) => {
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
					const guard = slot.guard;
					slot.guard = undefined;
					slot.channel = undefined;
					if (channel && this.channels.get(channel.key) === channel) {
						const trimmed = compactPauses(data.audio, data.sampleRate);
						const clip = wave(trimmed, data.sampleRate);
						channel.url = URL.createObjectURL(clip.blob);
						channel.levels = clip.levels;
						if (!this.timer) this.timer = window.setInterval(this.tick, 100);
						channel.audio.src = channel.url;
						channel.startedAt = performance.now();
						channel.audio.playbackRate = this.target(channel);
						if (guard) {
							const valid = await guard();
							if (this.channels.get(channel.key) !== channel) return;
							if (!valid) {
								channel.audio.onended?.(new Event("ended"));
								return;
							}
						}
						channel.audio.play().catch(() => {
							if (this.channels.get(channel.key) === channel) this.failed();
						});
					}
				}
				this.pump();
			};
			worker.postMessage({ init: true, ages: this.ages, files: this.files });
		});
	}
	say(key: string, parts: Line[], important = false, guard?: () => Promise<boolean>) {
		const line = parts[0];
		if (!line) return;
		if (this.abort.signal.aborted) return;
		let c = this.channels.get(key);
		if (!c) {
			const audio = new Audio();
			audio.preservesPitch = true;
			const pan = this.context.createStereoPanner();
			pan.pan.value = line.pan;
			const source = this.context.createMediaElementSource(audio);
			source.connect(pan).connect(this.gain);
			const channel: Channel = {
				key,
				lane: key.split("/")[0],
				queue: [],
				queuedAt: 0,
				startedAt: 0,
				audio,
				source,
				pan,
				busy: false,
			};
			c = channel;
			this.channels.set(key, c);
			audio.onended = () => {
				if (channel.url) URL.revokeObjectURL(channel.url);
				channel.url = undefined;
				this.paint(channel.lane, 0);
				channel.busy = false;
				if (!channel.queue.length) this.stop(key);
				this.pump();
			};
			audio.onerror = () => this.failed();
		}
		// One pending report plus its successor crosses the two-message limit.
		// Keep the active sentence, never stale continuations or an older reviewer.
		if (!important)
			for (const peer of supersedeWaiting(this.channels.values(), c.lane)) {
				if (peer !== c && !peer.busy && !peer.queue.length) this.stop(peer.key, false);
			}
		const report = { guard, parts: [...parts], queuedAt: performance.now(), started: false, important };
		const firstNormal = important ? c.queue.findIndex((item) => !item.important) : -1;
		if (firstNormal < 0) c.queue.push(report);
		else c.queue.splice(firstNormal, 0, report);
		this.pump();
	}
	pending(key: string) {
		return this.channels.has(key);
	}
	private pump() {
		// A new reviewer shares the same stereo position. Wait for the previous speaker.
		// A busy channel owns its lane until the sentence ends. Then serve
		// protected events before normal speech, including across a QC handoff.
		const lanes = new Set<string>();
		const order = [...this.channels.values()].sort(
			(a, b) =>
				Number(b.busy) - Number(a.busy) ||
				Number(!!b.queue[0]?.important) - Number(!!a.queue[0]?.important) ||
				(a.queue[0]?.queuedAt ?? 0) - (b.queue[0]?.queuedAt ?? 0),
		);
		for (const c of order) {
			const lane = c.lane;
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
			const message = c.queue[0];
			const line = message?.parts.shift();
			if (!message || !line) continue;
			slot.guard = message.guard;
			message.started = true;
			if (!message.parts.length) c.queue.shift();
			c.queuedAt = message.queuedAt;
			slot.worker.postMessage({ ...line, ages: this.ages });
		}
		const all = [...this.channels.values()];
		this.update(
			all.filter((c) => c.url).map((c) => c.key),
			all.reduce((sum, c) => sum + c.queue.filter((report) => !report.started).length, 0),
		);
	}
	stop(key: string, pump = true) {
		const c = this.channels.get(key);
		if (!c) return;
		this.channels.delete(key);
		if (c.busy) this.paint(c.lane, 0);
		if (!this.channels.size) {
			clearInterval(this.timer);
			this.timer = 0;
		}
		c.audio.onended = null;
		c.audio.onerror = null;
		c.audio.pause();
		c.source.disconnect();
		c.pan.disconnect();
		if (c.url) URL.revokeObjectURL(c.url);
		if (pump && !this.abort.signal.aborted) this.pump();
	}
	close() {
		this.abort.abort();
		this.files = [];
		clearInterval(this.timer);
		for (const s of this.slots) s.worker.terminate();
		for (const key of this.channels.keys()) this.stop(key);
		if (this.url) URL.revokeObjectURL(this.url);
		void this.context.close();
	}
}
