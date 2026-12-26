import { renderPlayerOrder } from "./playerOrder";
import { lobbyCountdown } from "./countdown";
import { showRoomCode } from "./sharing";
import topics from "../src/topics.json";
import { createTopicFilters } from "./topicFilters";
import { syncSound } from "./sound";
import { avatars } from "../src/protocol";
import { avatar } from "./avatar";
import { renderWheel } from "./wheel";
import { renderAnomia } from "./anomia";
import { games } from "../src/games/registry";
import type { Snapshot, Update } from "../src/protocol";
import { connect, disconnect, saved, send } from "./connection";

function el<T extends HTMLElement = HTMLElement>(id: string) {
	const element = document.querySelector<T>("#" + id);
	if (!element) {
		throw new Error("Missing element " + id);
	}
	return element;
}
const nickname = el<HTMLInputElement>("nickname");
const code = el<HTMLInputElement>("code");
const submit = el<HTMLButtonElement>("submit");
let me = "";
let current: Snapshot | undefined;
let joining = false;
let personalLobby = false;
let pendingLobby: Snapshot | undefined;
let connected = false;
let receivedAt = 0;
const menu = el<HTMLDialogElement>("roomMenu");

let toastTimer = 0;
function hostNotice(room: Snapshot) {
	const toast = el("hostToast");
	if (!room.actingHost && !current?.actingHost) {
		return;
	}
	if (room.actingHost === current?.actingHost && room.host === current?.host) {
		return;
	}
	clearTimeout(toastTimer);
	toast.hidden = true;
	if (!isRunning(room)) {
		return;
	}
	const name = room.players.find((p) => p.id === room.actingHost)?.name;
	toast.textContent = room.actingHost
		? room.actingHost === me
			? "你是暫時房主，可在 ••• 結束遊戲"
			: `${name} 暫時代管遊戲`
		: "房主已接手遊戲";
	toast.hidden = false;
	toastTimer = window.setTimeout(() => {
		toast.hidden = true;
	}, 3500);
}
const menuOrder = el<HTMLDetailsElement>("menuOrder");
let orderKey = "";
let draftOrder: Array<string> = [];
el("saveOrder").onclick = () => {
	if (!current?.matchId || !connected || menuOrder.hidden) {
		return;
	}
	send({ type: "reorder", matchId: current.matchId, ids: draftOrder });
	menu.close();
};
function updateHostMenu(room: Snapshot) {
	const active = isRunning(room) && !personalLobby;
	const manager = active && (room.actingHost ?? room.host) === me;
	menuOrder.hidden = !manager;
	el<HTMLButtonElement>("saveOrder").disabled = !connected || !room.matchId;
	if (manager) {
		const ids = room.anomia?.players.map((p) => p.id) ?? Object.keys(room.wheel?.scores ?? {});
		const key = JSON.stringify([room.matchId, ...ids]);
		if (key !== orderKey) {
			orderKey = key;
			draftOrder = ids;
			renderPlayerOrder(room, draftOrder, el("menuOrderList"), menu);
		}
	} else {
		orderKey = "";
		menuOrder.open = false;
	}
	const end = el<HTMLButtonElement>("endGame");
	end.hidden = !manager;
	end.disabled = !connected || !room.matchId;
	const status = el("hostStatus");
	status.hidden = !active || !room.actingHost;
	status.textContent =
		room.actingHost === me
			? "你是暫時房主，原房主回來後會自動接手。"
			: `暫時房主：${room.players.find((p) => p.id === room.actingHost)?.name ?? ""}`;
}

function mode(join: boolean) {
	joining = join;
	el("create").setAttribute("aria-pressed", String(!join));
	el("join").setAttribute("aria-pressed", String(join));
	el("codeField").hidden = !join;
	code.required = join;
	code.disabled = !join;
	el("hint").hidden = !join;
	el("notice").textContent = "";
	busy(false);
}
function busy(value: boolean) {
	submit.disabled = value;
	el<HTMLButtonElement>("openGenerator").disabled = value;
	el<HTMLButtonElement>("create").disabled = value;
	el<HTMLButtonElement>("join").disabled = value;
	el("action").textContent = value ? "連線中…" : joining ? "加入房間" : "建立房間";
}
el("create").onclick = () => mode(false);
el("join").onclick = () => mode(true);
const avatarPicker = el("avatars");
const initial = Math.floor(Math.random() * avatars.length);
const choices = avatars.map(([, , name], index) => {
	const label = document.createElement("label");
	const radio = document.createElement("input");
	radio.type = "radio";
	radio.name = "avatar";
	radio.checked = index === initial;
	radio.setAttribute("aria-label", name);
	label.append(radio, avatar(index));
	avatarPicker.append(label);
	return radio;
});
code.oninput = () => {
	code.value = code.value.replaceAll(/\D/g, "");
};
el("entry").onsubmit = (event) => {
	event.preventDefault();
	if (submit.disabled) {
		return;
	}
	if (!nickname.value.trim()) {
		el("notice").textContent = "請先輸入暱稱";
		nickname.focus();
		return;
	}
	busy(true);
	el("notice").textContent = "";
	connect(
		joining ? code.value : "new",
		{ type: "enter", name: nickname.value, avatar: choices.findIndex((r) => r.checked) },
		receive,
		closed,
	);
};

function receive(data: Update) {
	if (data.type === "error") {
		el("notice").textContent = data.message;
		return;
	}
	if (data.type === "welcome") {
		if (personalLobby && current && isRunning(current)) {
			send({ type: "away", away: true });
		}
		me = data.id;
		if (location.search) {
			const url = new URL(location.href);
			url.searchParams.delete("room");
			history.replaceState(null, "", url);
		}
		return;
	}
	// Keep the results visible on each guest's phone until they return individually.
	if (
		!personalLobby &&
		data.room.host !== me &&
		!data.room.wheel &&
		!data.room.anomia &&
		(current?.wheel?.phase === "finished" || current?.anomia?.phase === "finished")
	) {
		pendingLobby = data.room;
		return;
	}
	pendingLobby = undefined;
	if (
		current?.game !== data.room.game ||
		!!current?.anomia !== !!data.room.anomia ||
		!!current?.wheel !== !!data.room.wheel
	) {
		personalLobby = false;
		menu.close();
	}
	const initializePicker =
		!current ||
		current.host !== data.room.host ||
		!!current.wheel ||
		!!current.anomia ||
		(!current.game && !current.preview);
	// Keep the lobby height stable while swapping settings, including locked previews.
	const lobby = el("room");
	if (data.room.wheel || data.room.anomia || !current || current.wheel || current.anomia) {
		lobby.style.minHeight = "";
	} else if (current.game !== data.room.game || current.preview !== data.room.preview) {
		lobby.style.minHeight = lobby.offsetHeight + "px";
	}
	hostNotice(data.room);
	current = data.room;
	receivedAt = performance.now();
	el("home").hidden = true;
	el("room").hidden = false;
	el("notice").textContent = "";
	render(current, true);
	if (current.host === me && !current.wheel && !current.anomia && initializePicker) {
		const i = Math.max(
			0,
			games.findIndex((g) => g.id === (current?.preview ?? current?.game)),
		);
		track.scrollLeft = tileLeft(i + 2);
		el("stage").hidden = !current.game;
		updatePicker();
		if (!current.game && !current.preview) {
			chooseGame(i);
		}
	}
}

function closed(retrying: boolean, reason: string) {
	syncSound();
	if (retrying && current) {
		render(current, false);
		return;
	}
	if (!retrying) {
		lobbyCountdown(0, () => {});
		current = undefined;
		pendingLobby = undefined;
		personalLobby = false;
		menu.close();
		el("home").hidden = false;
		el("room").hidden = true;
		busy(false);
	}
	el("notice").textContent = reason;
}

const track = el("choices");
const prevGame = el<HTMLButtonElement>("prevGame");
const nextGame = el<HTMLButtonElement>("nextGame");
// Repeat the end cards so the first and last games also have two neighbours.
const tiles = [...games.slice(-2), ...games, ...games.slice(0, 2)].map((g, slot) => {
	const index = games.indexOf(g);
	const button = document.createElement("button");
	button.type = "button";
	const icon = document.createElement("span");
	icon.setAttribute("aria-hidden", "true");
	icon.textContent = !g.available ? "🔒" : g.id === "letter-wheel" ? "💣" : "🃏";
	button.append(icon, g.title);
	if (!g.available) {
		button.className = "locked";
		const note = document.createElement("small");
		note.textContent = "尚未開放";
		button.append(note);
	}
	button.style.setProperty(
		"--tile",
		["var(--pink)", "var(--mint)", "var(--gold)", "var(--lilac)"][index % 4],
	);
	if (slot < 2 || slot >= games.length + 2) {
		button.setAttribute("aria-hidden", "true");
	}
	button.onclick = () => scrollToTile(slot);
	track.append(button);
	return button;
});
function tileLeft(slot: number) {
	return tiles[slot].offsetLeft - tiles[0].offsetLeft;
}
function currentSlot() {
	const step = tileLeft(1);
	return step ? Math.max(0, Math.min(tiles.length - 1, Math.round(track.scrollLeft / step))) : 2;
}
function gameIndex() {
	return (currentSlot() + games.length - 2) % games.length;
}
function updatePicker() {
	const slot = currentSlot();
	tiles.forEach((tile, i) => {
		tile.classList.toggle("centered", i === slot);
		tile.tabIndex = i === slot && i >= 2 && i < tiles.length - 2 ? 0 : -1;
	});
	el("gamePosition").textContent = `${gameIndex() + 1} / ${games.length}`;
}
function scrollToTile(slot: number) {
	if (!tiles[slot]) {
		return;
	}
	track.scrollTo({
		left: tileLeft(slot),
		behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
	});
}
function slideGame(direction: number) {
	if (current?.host === me) {
		scrollToTile(currentSlot() + direction);
	}
}
let pickerTimer = 0;
function chooseGame(i: number) {
	const game = games[i];
	if (!current || current.host !== me || !connected || current.wheel || current.anomia || !game) {
		return;
	}
	el("stage").inert = (current.preview ?? current.game) !== game.id;
	if ((current.preview ?? current.game) !== game.id) {
		send({ type: "select", game: game.id });
	}
}
track.onscroll = () => {
	updatePicker();
	clearTimeout(pickerTimer);
	pickerTimer = window.setTimeout(() => {
		if (track.clientWidth) {
			const i = gameIndex();
			if (currentSlot() !== i + 2) {
				track.classList.add("recenter");
				track.scrollLeft = tileLeft(i + 2);
				updatePicker();
				void track.offsetWidth;
				track.classList.remove("recenter");
			}
			chooseGame(i);
		}
	}, 120);
};
new ResizeObserver(updatePicker).observe(track);
prevGame.onclick = () => slideGame(-1);
nextGame.onclick = () => slideGame(1);
track.onkeydown = (event) => {
	if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
		event.preventDefault();
		slideGame(event.key === "ArrowLeft" ? -1 : 1);
		track.focus({ preventScroll: true });
	}
};
function isRunning(snapshot: Snapshot) {
	return (
		!!(snapshot.anomia && snapshot.anomia.phase !== "finished") ||
		!!(snapshot.wheel && snapshot.wheel.phase !== "finished")
	);
}
function render(snapshot: Snapshot, online: boolean) {
	connected = online;
	if (menu.open) {
		updateHostMenu(snapshot);
	}
	const now = (snapshot.now ?? Date.now()) + Math.floor(performance.now() - receivedAt);
	const remaining = personalLobby ? 0 : (snapshot.startsAt ?? 0) - now;
	const counting = remaining > 0;
	lobbyCountdown(remaining, () => {
		if (current === snapshot) {
			render(snapshot, connected);
		}
	});
	const room: Snapshot =
		personalLobby || counting
			? { ...snapshot, game: null, wheel: undefined, anomia: undefined }
			: { ...snapshot, now };
	const playing = !!room.wheel || !!room.anomia;
	el("gameMenu").hidden = !playing;
	el("shareRoom").hidden = playing;
	const running = isRunning(snapshot);
	el("resumeGame").hidden = !personalLobby || !running;
	el("gamePicker").hidden = personalLobby && running;
	const following = room.host !== me;
	track.classList.toggle("following", following);
	track.tabIndex = following ? -1 : 0;
	prevGame.hidden = nextGame.hidden = following;
	el("lobbyHeading").textContent =
		personalLobby && running ? "遊戲進行中" : room.host === me ? "選擇遊戲" : "遊戲大廳";
	el("resumeGame").textContent = "回到遊戲";
	const host = room.host === me;
	el("roomLabel").hidden = !!room.wheel || !!room.anomia;
	el("sound").hidden = !room.wheel;
	syncSound(online ? room.wheel : undefined, room.now, me);
	const game = games.find((g) => g.id === room.game);
	el("number").classList.toggle("game-name", !!room.wheel || !!room.anomia);
	el("number").textContent =
		(room.wheel || room.anomia) && game ? `${room.wheel ? "💣 " : "🃏 "}${game.title}` : room.code;
	el("status").textContent = online ? "已連線" : "重連中…";
	el("status").classList.toggle("offline", !online);
	const preparing =
		(room.game === "letter-wheel" && !room.wheel) || (room.game === "word-turn" && !room.anomia);
	const others = room.players.slice(1);
	el("count").textContent =
		preparing && others.length
			? others.filter((p) => p.online && p.ready).length + " / " + others.length + " 已準備"
			: room.players.filter((p) => p.online).length + " 人在線";
	el("players").replaceChildren(
		...room.players.map((player) => {
			const li = document.createElement("li");
			li.append(avatar(player.avatar), player.name);
			if (player.id === me) {
				li.append("（你）");
			}
			if (player.id === room.host || player.id === room.actingHost) {
				const badge = document.createElement("small");
				badge.textContent = player.id === room.host ? "房主" : "暫時房主";
				li.append(badge);
			} else if (preparing) {
				const status = document.createElement("small");
				status.className = player.online && player.ready ? "prepared" : "pending";
				status.textContent = !player.online
					? "暫離 · 未準備"
					: player.ready
						? "✓ 已準備"
						: "未準備";
				li.append(status);
			}
			if (!player.online && (!preparing || player.id === room.host)) {
				li.append(" 暫離");
			}
			return li;
		}),
	);
	el("lobby").hidden = playing;
	el("stage").hidden = !game;
	el("stage").inert = false;
	const wheel = room.game === "letter-wheel";
	el("roster").hidden = !!room.wheel || !!room.anomia;
	el("wheel").hidden = !wheel;
	el("anomia").hidden = room.game !== "word-turn";
	el("placeholder").hidden = wheel || room.game === "word-turn";
	el("title").hidden = playing || preparing;
	el("emblem").hidden = wheel || room.game === "word-turn";
	renderWheel(room, me, online);
	renderAnomia(room, me, online);

	if (game) {
		el("emblem").textContent = game.id === "word-turn" ? "字" : "💣";
		el("title").textContent = game.title;
		el("back").hidden =
			preparing || !!room.anomia || (!!room.wheel && room.wheel.phase !== "finished");
		el<HTMLButtonElement>("back").disabled = !online;
		el("waiting").hidden = host || wheel || game.id === "word-turn";
	}
	if (!playing) {
		el("guide").textContent =
			personalLobby && running
				? "遊戲仍在進行，你的座位已保留。"
				: host
					? "左右滑動即可切換遊戲。"
					: game || room.preview
						? "跟隨房主選擇遊戲"
						: "等待房主選擇遊戲…";
		tiles.forEach((tile) => {
			tile.disabled = !host || !online;
		});
		if ((following && !counting) || (personalLobby && !running)) {
			const i = Math.max(
				0,
				games.findIndex((g) => g.id === (snapshot.preview ?? snapshot.game)),
			);
			const slot = currentSlot();
			if (personalLobby || slot < 2 || slot >= games.length + 2) {
				track.scrollLeft = tileLeft(i + 2);
			} else if (gameIndex() !== i) {
				scrollToTile(
					slot === 2 && i === games.length - 1
						? 1
						: slot === games.length + 1 && i === 0
							? games.length + 2
							: i + 2,
				);
			}
		}
		updatePicker();
	}
}
function setPersonalLobby(value: boolean) {
	if (!current) {
		return;
	}
	if (value && pendingLobby) {
		personalLobby = true;
		receive({ type: "state", room: pendingLobby });
		return;
	}
	const running = isRunning(current);
	if (value && !running && !current.wheel && !current.anomia && current.host !== me) {
		return;
	}
	if (
		value &&
		running &&
		!window.confirm(
			(current.actingHost ?? current.host) === me
				? "確定返回大廳嗎？下一位在線玩家會自動接任暫時房主。"
				: "確定要返回大廳嗎？遊戲會繼續，暫離期間會跳過你的回合。",
		)
	) {
		return;
	}
	menu.close();
	if (running) {
		send({ type: "away", away: value });
	}
	if (value && !running && current.host === me && current.game) {
		send({ type: "select", game: current.game });
		return;
	}
	personalLobby = value;
	render(current, connected);
	window.scrollTo(0, 0);
}
for (const id of ["back", "menuBack", "anomiaTableBack", "anomiaBack"]) {
	el(id).onclick = () => setPersonalLobby(true);
}
el("resumeGame").onclick = () => setPersonalLobby(false);
function openMenu(share: boolean) {
	if (!current) {
		return;
	}
	orderKey = "";
	menuOrder.open = false;
	updateHostMenu(current);
	el("menuCode").textContent = current.code;
	el("menuBack").hidden = share || personalLobby || !current.game;
	el("qrPanel").hidden = !share;
	if (share) {
		void showRoomCode(current.code);
	}
	menu.showModal();
}
el("shareRoom").onclick = () => openMenu(true);
el("anomiaTableLeave").onclick = el("gameMenu").onclick = () => openMenu(false);
el("menuShare").onclick = () => {
	if (!current) {
		return;
	}
	el("qrPanel").hidden = false;
	void showRoomCode(current.code);
};
el("endGame").onclick = () => {
	if (
		!current?.matchId ||
		!connected ||
		!isRunning(current) ||
		(current.actingHost ?? current.host) !== me
	) {
		return;
	}
	if (!window.confirm("確定結束遊戲嗎？所有人都會回到大廳，本局進度和分數會清除。")) {
		return;
	}
	send({ type: "endGame", matchId: current.matchId });
	menu.close();
};
el("closeMenu").onclick = () => menu.close();
function leaveRoom() {
	if (!window.confirm("確定要離開房間嗎？")) {
		return;
	}
	send({ type: "leave" });
	disconnect();
	code.value = "";
	closed(false, "");
}
el("leave").onclick = leaveRoom;

const invite = new URL(location.href).searchParams.get("room") ?? "";
const invited = /^[0-9]{4}$/.test(invite);
mode(invited);
if (invited) {
	code.value = invite;
}
busy(true);
const session = await saved(invited ? invite : undefined);
if (session) {
	connect(session.code, { type: "resume", token: session.token }, receive, closed);
} else {
	busy(false);
}

const draw = el<HTMLButtonElement>("drawTopic");
const drawTopics = topics.map(({ zh, cn, en, category, breadth }) => ({
	zh,
	cn,
	en: en ?? "",
	range: category + (breadth?.replace(/^[123]\s*/, "") || "未分類"),
}));
const ranges = createTopicFilters(el("drawFilters"));
const rangeDialog = el<HTMLDialogElement>("rangeDialog");
const applyRange = el<HTMLButtonElement>("applyRange");
let pool = drawTopics;
let deck: typeof drawTopics = [];
let lastTopic: (typeof drawTopics)[number] | undefined;
function selectedPool() {
	const selected = new Set(ranges.filter(({ box }) => box.checked).map(({ box }) => box.value));
	return drawTopics.filter((t) => selected.has(t.range));
}
function previewRange() {
	const count = selectedPool().length;
	applyRange.disabled = !count;
	el("drawCount").textContent = count ? `共 ${count} 題` : "請至少選一個範圍";
}
for (const { box, label } of ranges) {
	label.hidden = !drawTopics.some((t) => t.range === box.value);
	box.onchange = previewRange;
}
el("rangeSummary").textContent = `共 ${pool.length} 題`;
el("drawRange").onclick = () => {
	for (const { box } of ranges) {
		box.checked = pool.some((t) => t.range === box.value);
	}
	previewRange();
	rangeDialog.showModal();
};
el("cancelRange").onclick = () => rangeDialog.close();
applyRange.onclick = () => {
	const next = selectedPool();
	if (next.length !== pool.length || next.some((topic, i) => topic !== pool[i])) {
		pool = next;
		deck = [];
		el("rangeSummary").textContent = `共 ${pool.length} 題`;
	}
	rangeDialog.close();
};
draw.onclick = () => {
	if (!deck.length) {
		deck = [...pool];
		const previous = lastTopic && deck.indexOf(lastTopic);
		if (previous !== undefined && previous >= 0) {
			deck.push(...deck.splice(previous, 1));
		}
	}
	const limit = deck.length > 1 && deck.at(-1) === lastTopic ? deck.length - 1 : deck.length;
	const [topic] = deck.splice(Math.floor(Math.random() * limit), 1);
	lastTopic = topic;
	el("topicZh").textContent = topic.zh;
	el("topicCn").textContent = topic.cn;
	el("topicEn").textContent = topic.en;
};
function showGenerator(open: boolean) {
	el("home").hidden = open;
	el("generator").hidden = !open;
	(open ? draw : el("openGenerator")).focus({ preventScroll: true });
	window.scrollTo(0, 0);
}
el("openGenerator").onclick = () => showGenerator(true);
el("closeGenerator").onclick = () => showGenerator(false);
