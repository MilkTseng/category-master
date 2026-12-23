import type { Wheel } from "../src/protocol";

const noise = () => 2 * Math.random() - 1;

// Build the clips once, at the device's sample rate.
function makeClips(ctx: AudioContext) {
	function clip(seconds: number, sample: (time: number) => number) {
		const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) {
			data[i] = sample(i / ctx.sampleRate);
		}
		return buffer;
	}

	const tau = 2 * Math.PI;
	// A short upward glide marks the handoff, distinct from the dry ticking.
	const pass = clip(0.18, (t) => {
		const phase = tau * (390 * t + 1500 * t * t);
		const envelope = Math.sin((Math.PI * t) / 0.18) ** 2;
		return envelope * (0.14 * Math.sin(phase) + 0.035 * Math.sin(2 * phase));
	});
	function tick(hz: number) {
		return clip(
			0.095,
			(t) =>
				Math.exp(-61 * t) * (0.18 * Math.sin(tau * hz * t) + 0.07 * Math.sin(tau * hz * 1.52 * t)) +
				0.09 * noise() * Math.exp(-400 * t),
		);
	}
	let rumble = 0;
	const blast = clip(1.15, (t) => {
		const n = noise();
		rumble += (0.035 + 0.24 * Math.exp(-13 * t)) * (n - rumble);
		// A falling pitch gives the burst a low thump, even on small speakers.
		const bass = Math.sin(tau * (52 * t + 4.4 * (1 - Math.exp(-31 * t))));
		return (
			0.29 * bass * Math.exp(-7 * t) +
			0.52 * rumble * Math.exp(-4.2 * t) +
			0.16 * n * Math.exp(-36 * t)
		);
	});
	return { pass, tick: tick(1380), tock: tick(970), blast };
}

let context: AudioContext | undefined;
let clips: ReturnType<typeof makeClips> | undefined;
let current: Wheel | undefined;
let deadline = 0;
let localPlayer = "";
const sources = new Set<AudioBufferSourceNode>();
const toggle = document.querySelector<HTMLButtonElement>("#sound");
let muted = false;

function silence() {
	for (const source of sources) {
		source.stop();
	}
	sources.clear();
}
function play(ctx: AudioContext, buffer: AudioBuffer, at: number) {
	const source = ctx.createBufferSource();
	source.buffer = buffer;

	source.connect(ctx.destination);
	sources.add(source);
	source.onended = () => {
		sources.delete(source);
		source.disconnect();
	};
	source.start(at);
}
function schedule() {
	silence();
	const ctx = context;
	if (!ctx || ctx.state !== "running" || muted || document.hidden || !current) {
		return;
	}
	clips ??= makeClips(ctx);
	const now = ctx.currentTime;
	if (current.phase !== "play" || current.active !== localPlayer) {
		return;
	}
	const remaining = (deadline - performance.now()) / 1000;
	if (remaining <= 0) {
		return;
	}
	// Anchor the accelerating beat to the deadline so a resumed vote stays in rhythm.
	const beats = [5, 4.35, 3.75, 3.2, 2.7, 2.25, 1.85, 1.5, 1.2, 0.95, 0.73, 0.53, 0.35, 0.19];
	for (const [index, second] of beats.entries()) {
		const delay = remaining - second;
		if (delay >= -0.04) {
			play(ctx, index % 2 ? clips.tock : clips.tick, now + Math.max(0, delay));
		}
	}
}
function unlock() {
	if (!current && !document.querySelector("#room:not([hidden])")) {
		return;
	}
	if (muted || typeof AudioContext === "undefined") {
		return;
	}
	if (!context) {
		try {
			context = new AudioContext();
		} catch {
			return;
		}
		context.onstatechange = schedule;
		if (context.state === "running") {
			schedule();
		}
	}
	if (context.state !== "running") {
		void context.resume().catch(() => {});
	}
}
document.addEventListener("click", unlock);
document.addEventListener("visibilitychange", schedule);
if (toggle) {
	const button = toggle;
	button.onclick = () => {
		muted = !muted;
		button.setAttribute("aria-pressed", String(!muted));
		button.title = muted ? "開啟音效" : "關閉音效";
		if (muted) {
			silence();
		} else {
			unlock();
			schedule();
		}
	};
}
export function syncSound(w?: Wheel, serverNow = Date.now(), me = "") {
	if (current?.turn === w?.turn && localPlayer === me) {
		return;
	}
	const explode = current?.phase === "play" && w?.phase === "break" && w.failed === me;
	const pass =
		current && w?.phase === "play" && current.round === w.round && current.active !== w.active;
	localPlayer = me;
	current = w;
	deadline = performance.now() + (w?.deadline ?? 0) - serverNow;
	schedule();
	if ((explode || pass) && context?.state === "running" && clips && !muted && !document.hidden) {
		play(context, explode ? clips.blast : clips.pass, context.currentTime);
	}
}
