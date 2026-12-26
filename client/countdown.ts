function showCount(count: HTMLElement, before: number, reduced: boolean) {
	const value = before > 600 ? String(Math.ceil((before - 600) / 1000)) : "Go!";
	if (count.textContent !== value) {
		count.textContent = value;
		if (!reduced) {
			count.animate(
				[
					{ transform: "scale(.6) rotate(-8deg)" },
					{ transform: "scale(1.1) rotate(3deg)", offset: 0.65 },
					{ transform: "none" },
				],
				{ duration: 280 },
			);
		}
	}
}

let frameId = 0;
export function lobbyCountdown(remaining: number, done: () => void) {
	cancelAnimationFrame(frameId);
	const overlay = document.getElementById("gameCountdown");
	const count = document.getElementById("countdown");
	const room = document.getElementById("room");
	if (!overlay || !count || !room) {
		return;
	}
	overlay.hidden = remaining <= 0;
	room.inert = remaining > 0;
	if (remaining <= 0) {
		count.textContent = "";
		return;
	}
	const end = performance.now() + remaining;
	const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
	function frame() {
		const left = end - performance.now();
		if (left <= 0) {
			done();
			return;
		}
		if (count) {
			showCount(count, left, reduced);
		}
		frameId = requestAnimationFrame(frame);
	}
	frame();
}
