import type { Snapshot } from "../src/protocol";

export function renderPlayerOrder(
	room: Snapshot,
	playerOrder: Array<string>,
	list: HTMLElement,
	dialog: HTMLDialogElement,
) {
	const members = new Map(room.players.map((player) => [player.id, player]));
	list.replaceChildren(
		...playerOrder.map((id, index) => {
			const member = members.get(id);
			const item = document.createElement("li");
			item.dataset.playerId = id;
			const name = document.createElement("span");
			name.textContent = member?.name ?? "玩家";
			const move = (to: number) => {
				const [moved] = playerOrder.splice(index, 1);
				playerOrder.splice(to, 0, moved);
				renderPlayerOrder(room, playerOrder, list, dialog);
			};
			const handle = document.createElement("button");
			handle.type = "button";
			handle.className = "anomia-drag-handle";
			handle.setAttribute(
				"aria-label",
				`拖曳 ${member?.name ?? "玩家"} 調整順序，也可用方向鍵移動`,
			);
			handle.onkeydown = (event) => {
				if (event.key === "ArrowUp" && index > 0) {
					event.preventDefault();
					move(index - 1);
				} else if (event.key === "ArrowDown" && index < playerOrder.length - 1) {
					event.preventDefault();
					move(index + 1);
				}
			};
			item.onpointerdown = (event) => {
				if (event.pointerType === "touch" && event.target !== handle) {
					return;
				}
				if (!event.isPrimary || event.button !== 0 || playerOrder.length < 2) {
					return;
				}
				event.preventDefault();

				const rows = Array.from(list.querySelectorAll("li"));
				const step = rows[1].offsetTop - rows[0].offsetTop;
				const start = event.clientY + dialog.scrollTop;
				let pointerY = event.clientY;
				let target = index;
				let frame = 0;
				item.classList.add("dragging");
				item.setPointerCapture(event.pointerId);
				const update = () => {
					if (!item.isConnected || !dialog.open) {
						return;
					}
					const bounds = dialog.getBoundingClientRect();
					const edge = Math.min(48, bounds.height / 6);
					const scroll =
						pointerY < bounds.top + edge ? -7 : pointerY > bounds.bottom - edge ? 7 : 0;
					if (scroll) {
						dialog.scrollTop += scroll;
					}
					const delta = Math.max(
						-index * step,
						Math.min((rows.length - 1 - index) * step, pointerY + dialog.scrollTop - start),
					);
					item.style.transform = `translateY(${delta}px)`;
					const next = index + Math.round(delta / step);
					if (next !== target) {
						target = next;
						rows.forEach((row, i) => {
							if (i === index) {
								return;
							}
							const shift = i > index && i <= target ? -step : i < index && i >= target ? step : 0;
							row.style.transform = `translateY(${shift}px)`;
						});
					}
					frame = scroll ? requestAnimationFrame(update) : 0;
				};
				item.onpointermove = (moveEvent) => {
					if (moveEvent.pointerId !== event.pointerId) {
						return;
					}
					pointerY = moveEvent.clientY;
					if (!frame) {
						frame = requestAnimationFrame(update);
					}
				};
				const finish = (end: PointerEvent) => {
					if (end.pointerId !== event.pointerId) {
						return;
					}
					const commit = end.type === "pointerup";
					cancelAnimationFrame(frame);
					if (commit) {
						pointerY = end.clientY;
						update();
						cancelAnimationFrame(frame);
					}
					item.onpointermove =
						item.onpointerup =
						item.onpointercancel =
						item.onlostpointercapture =
							null;
					const offset = item.getBoundingClientRect().top;
					rows.forEach((row) => row.style.removeProperty("transform"));
					item.classList.remove("dragging");
					if (commit && target !== index) {
						move(target);
						const placed = list.querySelectorAll("li")[target];
						if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
							placed.animate(
								[
									{ transform: `translateY(${offset - placed.getBoundingClientRect().top}px)` },
									{ transform: "translateY(0)" },
								],
								{ duration: 150, easing: "ease-out" },
							);
						}
					}
				};
				item.onpointerup = item.onpointercancel = item.onlostpointercapture = finish;
			};
			item.append(name, handle);
			return item;
		}),
	);
}
