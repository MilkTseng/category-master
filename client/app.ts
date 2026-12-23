import { syncSound } from "./sound";
import { avatars } from "../src/protocol";
import { avatar } from "./avatar";
import { renderWheel } from "./wheel";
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

function mode(join: boolean) {
	joining = join;
	el("create").setAttribute("aria-pressed", String(!join));
	el("join").setAttribute("aria-pressed", String(join));
	el("codeField").hidden = !join;
	code.required = join;
	code.disabled = !join;
	el("hint").textContent = join
		? "向房主取得 4 位數的房間代碼"
		: "建立房間後，分享代碼邀請朋友加入";
	el("notice").textContent = "";
	busy(false);
}
function busy(value: boolean) {
	submit.disabled = value;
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
		me = data.id;
		return;
	}
	current = data.room;
	el("home").hidden = true;
	el("room").hidden = false;
	el("notice").textContent = "";
	render(current, true);
}

function closed(retrying: boolean, reason: string) {
	syncSound();
	if (retrying && current) {
		render(current, false);
		return;
	}
	if (!retrying) {
		current = undefined;
		el("home").hidden = false;
		el("room").hidden = true;
		busy(false);
	}
	el("notice").textContent = reason;
}

function render(room: Snapshot, online: boolean) {
	const host = room.host === me;
	el("roomLabel").hidden = !!room.wheel;
	el("sound").hidden = !room.wheel;
	syncSound(online ? room.wheel : undefined, room.now, me);
	el("number").classList.toggle("game-name", !!room.wheel);
	el("number").textContent = room.wheel ? "💣 傳炸彈" : room.code;
	el("status").textContent = online ? "已連線" : "重連中…";
	el("status").classList.toggle("offline", !online);
	const preparing = room.game === "letter-wheel" && !room.wheel;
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
			if (player.id === room.host) {
				const badge = document.createElement("small");
				badge.textContent = "房主";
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
	const game = games.find((g) => g.id === room.game);
	el("lobby").hidden = !!game;
	el("stage").hidden = !game;
	const wheel = room.game === "letter-wheel";
	el("roster").hidden = !!room.wheel;
	el("wheel").hidden = !wheel;
	el("placeholder").hidden = wheel;
	el("title").hidden = !!room.wheel;
	el("emblem").hidden = wheel;
	renderWheel(room, me, online);

	if (game) {
		el("emblem").textContent = game.id === "word-turn" ? "字" : "💣";
		el("title").textContent = game.title;
		el("back").hidden = !host || (!!room.wheel && room.wheel.phase !== "finished");
		el<HTMLButtonElement>("back").disabled = !online;
		el("waiting").hidden = host || wheel;
	} else {
		el("guide").textContent = host ? "選擇後，所有玩家會一起進入準備畫面。" : "等待房主選擇遊戲…";
		el("choices").replaceChildren(
			...games.map((g) => {
				const button = document.createElement("button");
				const icon = document.createElement("span");
				icon.textContent = g.available ? "💣" : "🔒";
				button.append(icon, g.title);
				button.disabled = !g.available || !host || !online;
				if (!g.available) {
					button.className = "locked";
					const note = document.createElement("small");
					note.textContent = "尚未開放";
					button.append(note);
				}
				button.onclick = () => send({ type: "select", game: g.id });
				return button;
			}),
		);
	}
}
el("back").onclick = () => send({ type: "select", game: null });
el("leave").onclick = () => {
	send({ type: "leave" });
	disconnect();
	code.value = "";
	closed(false, "");
};

mode(false);
busy(true);
const session = await saved();
if (session) {
	connect(session.code, { type: "resume", token: session.token }, receive, closed);
} else {
	busy(false);
}
