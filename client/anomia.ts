import { createTopicFilters } from "./topicFilters";
import { avatar as makeAvatar } from "./avatar";
import { anomiaQuestionCounts, avatars } from "../src/protocol";
import type { Anomia, AnomiaCard, Snapshot } from "../src/protocol";
import { send } from "./connection";

function get<T extends HTMLElement = HTMLElement>(id: string) {
	const element = document.querySelector<T>("#" + id);
	if (!element) {
		throw new Error("Missing element " + id);
	}
	return element;
}

let lastDuel = "";
let visibleDuel = "";
let duelTimer: ReturnType<typeof setTimeout> | undefined;
let lastTouchTapAt = 0;
let lastTouchDrawAt = 0;
let previousTableCardSignature: string | undefined;
let previousTableDrawCount: number | undefined;
let previousTablePhase: Anomia["phase"] | undefined;
let previousTableScore: number | undefined;
const settings = get<HTMLFormElement>("anomiaSettings");
const language = get<HTMLSelectElement>("anomiaLanguage");
const mode = get<HTMLSelectElement>("anomiaMode");
const questions = get<HTMLInputElement>("anomiaQuestions");
const wildcards = get<HTMLInputElement>("anomiaWildcards");
const dialog = get<HTMLDialogElement>("anomiaSettingsDialog");
const topicFilters = createTopicFilters(get("anomiaFilters"), ["一般主題"], true);
let playerOrder: Array<string> = [];

for (const count of anomiaQuestionCounts) {
	const tick = document.createElement("i");
	tick.textContent = String(count);
	get("anomiaQuestionsTicks").append(tick);
}

function selectedFilters() {
	return topicFilters.filter(({ box }) => box.checked && !box.disabled).map(({ box }) => box.value);
}

function updateQuestionSlider() {
	for (const tick of get("anomiaQuestionsTicks").children) {
		tick.classList.toggle("current", tick.textContent === questions.value);
	}
	const label = questions.value + " 題";
	get<HTMLOutputElement>("anomiaQuestionsValue").value = label;
	questions.setAttribute("aria-valuetext", label);
}

function updatePlayerOrder(room: Snapshot) {
	const ids = room.players.map((player) => player.id);
	playerOrder = [
		...playerOrder.filter((id) => ids.includes(id)),
		...ids.filter((id) => !playerOrder.includes(id)),
	];
	const order = get("anomiaPlayerOrder");
	order.hidden = mode.value !== "table";
	const members = new Map(room.players.map((player) => [player.id, player]));
	get("anomiaPlayerOrderList").replaceChildren(
		...playerOrder.map((id, index) => {
			const member = members.get(id);
			const item = document.createElement("li");
			item.dataset.playerId = id;
			const name = document.createElement("span");
			name.textContent = member?.name ?? "玩家";
			const move = (to: number) => {
				const [moved] = playerOrder.splice(index, 1);
				playerOrder.splice(to, 0, moved);
				updatePlayerOrder(room);
			};
			const handle = document.createElement("button");
			let dragOffsetX = 0;
			let dragOffsetY = 0;
			let placeholder: HTMLLIElement | undefined;
			const clearDrag = () => {
				item.classList.remove("dragging");
				item.removeAttribute("style");
				placeholder?.remove();
				placeholder = undefined;
				for (const row of get("anomiaPlayerOrderList").querySelectorAll("li")) {
					row.classList.remove("drop-target");
				}
			};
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
			handle.onpointerdown = (event) => {
				if (event.pointerType === "mouse" && event.button !== 0) {
					return;
				}
				event.preventDefault();
				const bounds = item.getBoundingClientRect();
				dragOffsetX = event.clientX - bounds.left;
				dragOffsetY = event.clientY - bounds.top;
				placeholder = document.createElement("li");
				placeholder.className = "anomia-player-order-placeholder";
				placeholder.style.height = `${bounds.height}px`;
				item.before(placeholder);
				item.classList.add("dragging");
				item.style.position = "fixed";
				item.style.left = `${bounds.left}px`;
				item.style.top = `${bounds.top}px`;
				item.style.width = `${bounds.width}px`;
				item.style.height = `${bounds.height}px`;
				item.style.zIndex = "10";
				item.style.pointerEvents = "none";
				handle.setPointerCapture(event.pointerId);
			};
			handle.onpointermove = (event) => {
				if (!handle.hasPointerCapture(event.pointerId)) {
					return;
				}
				item.style.left = `${event.clientX - dragOffsetX}px`;
				item.style.top = `${event.clientY - dragOffsetY}px`;
				for (const row of get("anomiaPlayerOrderList").querySelectorAll("li")) {
					row.classList.remove("drop-target");
				}
				const target = document
					.elementFromPoint(event.clientX, event.clientY)
					?.closest<HTMLLIElement>("#anomiaPlayerOrderList li[data-player-id]");
				if (target && target !== item) {
					target.classList.add("drop-target");
				}
			};
			handle.onpointerup = (event) => {
				const target = document
					.elementFromPoint(event.clientX, event.clientY)
					?.closest<HTMLLIElement>("#anomiaPlayerOrderList li[data-player-id]");
				const targetIndex = target ? playerOrder.indexOf(target.dataset.playerId ?? "") : -1;
				const bounds = target?.getBoundingClientRect();
				const afterTarget = !!bounds && event.clientY > bounds.top + bounds.height / 2;
				clearDrag();
				if (!target || target === item) {
					return;
				}
				let nextIndex = targetIndex + Number(afterTarget);
				if (index < nextIndex) {
					nextIndex--;
				}
				if (nextIndex !== index && nextIndex >= 0) {
					move(nextIndex);
				}
			};
			handle.onpointercancel = () => {
				clearDrag();
			};
			item.append(name, handle);
			return item;
		}),
	);
}

function updateSettings(room: Snapshot, online: boolean, host: boolean) {
	const start = get<HTMLButtonElement>("anomiaStart");
	updatePlayerOrder(room);
	const counts = room.anomiaTopicCounts;
	if (!counts) {
		start.disabled = true;
		return;
	}
	const amounts = language.value === "zh" ? counts.zh : counts.en;
	for (const { box, label, breadth } of topicFilters) {
		const empty = !amounts[box.value];
		if (empty && !box.disabled) {
			box.dataset.selected = String(box.checked);
			box.checked = false;
		} else if (!empty && box.disabled) {
			box.checked = box.dataset.selected === "true";
		}
		box.disabled = empty;
		label.hidden = empty && breadth === "未分類";
		label.title = empty ? "尚無可用題目" : amounts[box.value] + " 題";
	}
	const total = selectedFilters().reduce((sum, filter) => sum + amounts[filter], 0);
	const questionCount = questions.valueAsNumber;
	const enough = total >= questionCount;
	get("anomiaSelection").textContent =
		total === 0
			? "請至少選一個可用分類"
			: enough
				? `已選 ${total} 題`
				: `題庫只有 ${total} 題，請增加分類或減少題數`;
	get<HTMLButtonElement>("anomiaApplySettings").disabled = !enough;
	const pending = room.players.slice(1).filter((player) => !player.online || !player.ready).length;
	start.disabled = !online || !host || room.players.length < 2 || pending > 0 || !enough;
	start.textContent =
		room.players.length < 2
			? "等待第 2 位玩家加入"
			: pending
				? `等待 ${pending} 位玩家準備`
				: "開始遊戲";
	get("anomiaConfigSummary").textContent = [
		mode.value === "table" ? "桌上玩" : "線上玩",
		language.value === "zh" ? "繁中" : "English",
		questions.value + " 題",
		wildcards.checked ? "含變色牌" : "無變色牌",
	].join(" · ");
}

settings.oninput = () => {
	updateQuestionSlider();
	if (setupRoom) {
		updateSettings(setupRoom, setupOnline, setupHost);
	}
};
const cancelSettings = () => {
	const saved = savedSettings;
	if (saved) {
		language.value = saved.language;
		mode.value = saved.mode;
		playerOrder = [...saved.playerOrder];
		questions.value = saved.questions;
		wildcards.checked = saved.wildcards;
		topicFilters.forEach(({ box }, index) => {
			box.disabled = false;
			box.checked = saved.filters[index];
		});
	}
	updateQuestionSlider();
	if (setupRoom) {
		updateSettings(setupRoom, setupOnline, setupHost);
	}
	dialog.close();
};
let savedSettings:
	| {
			language: string;
			mode: string;
			playerOrder: Array<string>;
			questions: string;
			wildcards: boolean;
			filters: Array<boolean>;
	  }
	| undefined;
let setupRoom: Snapshot | undefined;
let setupOnline = false;
let setupHost = false;
get("anomiaOpenSettings").addEventListener("click", () => {
	savedSettings = {
		language: language.value,
		mode: mode.value,
		playerOrder: [...playerOrder],
		questions: questions.value,
		wildcards: wildcards.checked,
		filters: topicFilters.map(({ box }) =>
			box.disabled ? box.dataset.selected === "true" : box.checked,
		),
	};
	dialog.showModal();
	dialog.scrollTop = 0;
});
get("anomiaCancelSettings").addEventListener("click", cancelSettings);
dialog.oncancel = (event) => {
	event.preventDefault();
	cancelSettings();
};
settings.onsubmit = (event) => {
	event.preventDefault();
	if (get<HTMLButtonElement>("anomiaApplySettings").disabled) {
		return;
	}
	dialog.close();
};
updateQuestionSlider();

function setTableMode(enabled: boolean) {
	get("anomiaOnlineView").hidden = enabled;
	get("anomiaTable").hidden = !enabled;
}

const symbolStyles = [
	{ color: "#ff8fa3", colorName: "粉紅色", shape: "circle", name: "圓形" },
	{ color: "#ffb366", colorName: "橘色", shape: "triangle", name: "三角形" },
	{ color: "#ffe066", colorName: "黃色", shape: "square", name: "正方形" },
	{ color: "#a7d676", colorName: "草綠色", shape: "diamond", name: "菱形" },
	{ color: "#72d6a0", colorName: "薄荷綠", shape: "pentagon", name: "五邊形" },
	{ color: "#70d6d0", colorName: "青綠色", shape: "hexagon", name: "六邊形" },
	{ color: "#77bde8", colorName: "天藍色", shape: "heptagon", name: "七邊形" },
	{ color: "#9aa9ff", colorName: "藍紫色", shape: "octagon", name: "八邊形" },
	{ color: "#b19cff", colorName: "紫色", shape: "star", name: "星形" },
	{ color: "#e99bd2", colorName: "粉紫色", shape: "parallelogram", name: "平行四邊形" },
	{ color: "#d5a77d", colorName: "棕色", shape: "cross", name: "十字形" },
	{ color: "#adb5bd", colorName: "灰色", shape: "chevron", name: "箭頭形" },
] as const;

function cardView(card: AnomiaCard | null, featured = false, emptyText = "目前無牌") {
	const cardElement = document.createElement("article");
	cardElement.className = "anomia-card" + (featured ? " featured" : "");
	if (!card) {
		cardElement.classList.add("empty");
		cardElement.textContent = emptyText;
		return cardElement;
	}
	if (card.wild) {
		cardElement.classList.add("wild");
	}
	const symbols = document.createElement("div");
	symbols.className = "anomia-symbols";
	for (const symbol of card.symbols) {
		const style = symbolStyles[symbol];
		const token = document.createElement("span");
		token.className = "anomia-symbol";
		token.dataset.shape = style.shape;
		token.style.setProperty("--symbol-color", style.color);
		token.setAttribute("role", "img");
		token.setAttribute("aria-label", `${style.colorName}，${style.name}`);
		const face = makeAvatar(symbol % avatars.length);
		face.removeAttribute("role");
		face.removeAttribute("aria-label");
		face.setAttribute("aria-hidden", "true");
		token.append(face);
		symbols.append(token);
	}
	cardElement.append(symbols);
	const topic = document.createElement("strong");
	topic.textContent = card.wild ? "變色牌" : (card.topic ?? "");
	cardElement.append(topic);
	return cardElement;
}

function drawRanking(
	a: Anomia,
	room: Snapshot,
	me: string,
	winnerLabel: HTMLElement = get("anomiaWinners"),
	scoreList: HTMLElement = get("anomiaScores"),
) {
	const byId = new Map(room.players.map((player) => [player.id, player]));
	const sorted = [...a.players].sort((first, second) => second.won - first.won);
	const high = sorted[0]?.won ?? 0;
	const winners = sorted.filter((player) => player.won === high);
	winnerLabel.textContent =
		(winners.length > 1 ? "並列冠軍：" : "冠軍：") +
		winners.map((player) => byId.get(player.id)?.name ?? "已離開").join("、");
	scoreList.replaceChildren(
		...sorted.map((player) => {
			const row = document.createElement("div");
			row.className = "anomia-score";
			const winner = winners.includes(player);
			row.classList.toggle("winner", winner);
			const member = byId.get(player.id);
			row.append(
				makeAvatar(member?.avatar),
				(member?.name ?? "已離開") + (player.id === me ? "（你）" : ""),
			);
			const total = document.createElement("strong");
			total.textContent = player.won + " 張";
			row.append(total);
			return row;
		}),
	);
}

function emptyCardPrompt(a: Anomia, me: string, activeName: string, cardsOnTop: number) {
	const activeIndex = a.players.findIndex((player) => player.id === a.active);
	if (cardsOnTop === 0 && activeIndex === 0) {
		return a.active === me ? "從你開始翻牌" : `從${activeName}開始`;
	}
	if (cardsOnTop === 1 && activeIndex === 1) {
		return a.active === me ? "換你翻牌" : `換${activeName}翻牌`;
	}
	return "目前無牌";
}

export function renderAnomia(room: Snapshot, me: string, online: boolean) {
	const root = get("anomia");
	root.hidden = room.game !== "word-turn";
	if (room.game !== "word-turn") {
		setTableMode(false);
		return;
	}

	const host = room.host === me;
	const match = room.anomia;
	const setup = get("anomiaSetup");
	const game = get("anomiaGame");
	setupRoom = room;
	setupOnline = online;
	setupHost = host;
	setup.hidden = !!match;
	game.hidden = !match;
	get("anomiaHost").hidden = !host;
	get<HTMLButtonElement>("anomiaOpenSettings").disabled = !online;
	const prepared = !!room.players.find((player) => player.id === me)?.ready;
	const ready = get<HTMLButtonElement>("anomiaReady");
	ready.hidden = host || !!match;
	ready.disabled = !online;
	ready.textContent = prepared ? "取消準備" : "準備";
	ready.classList.toggle("prepared", prepared);
	ready.onclick = () => send({ type: "ready", ready: !prepared });

	if (!match) {
		if (duelTimer) {
			clearTimeout(duelTimer);
			duelTimer = undefined;
		}
		lastDuel = "";
		visibleDuel = "";
		previousTableCardSignature = undefined;
		previousTableDrawCount = undefined;
		previousTablePhase = undefined;
		previousTableScore = undefined;
		lastTouchTapAt = 0;
		lastTouchDrawAt = 0;
		get("anomiaTableCard").replaceChildren();
		get("anomiaTableResults").hidden = true;
		setTableMode(false);
		if (host) {
			updateSettings(room, online, host);
		} else if (dialog.open) {
			dialog.close();
		}
		const pending = room.players
			.slice(1)
			.filter((player) => !player.online || !player.ready).length;
		get("anomiaInstructions").textContent = host
			? room.players.length < 2
				? "至少需要 2 位玩家，其他玩家加入後即可開始。"
				: pending
					? `等待 ${pending} 位玩家準備。`
					: "設定遊玩模式、語言、題數與題庫範圍後開始。"
			: prepared
				? "已準備，等待房主開始遊戲…"
				: "準備好後，請按「準備」。";
		const start = get<HTMLButtonElement>("anomiaStart");
		start.onclick = () => {
			send({
				type: "anomiaStart",
				mode: mode.value === "table" ? "table" : "online",
				playerOrder:
					mode.value === "table"
						? [...playerOrder]
						: (setupRoom?.players.map((player) => player.id) ?? []),
				language: language.value === "en" ? "en" : "zh",
				filters: selectedFilters(),
				questions: questions.valueAsNumber,
				wildcards: wildcards.checked,
			});
		};
		lastDuel = "";
		return;
	}

	if (dialog.open) {
		dialog.close();
	}
	renderBoard(match, room, me, online);
}

function renderBoard(a: Anomia, room: Snapshot, me: string, online: boolean) {
	setTableMode(a.mode === "table");
	const players = a.players;
	const mine = players.find((player) => player.id === me);
	const activeName = room.players.find((player) => player.id === a.active)?.name ?? "玩家";
	const cardsOnTop = players.filter((player) => player.top !== null).length;
	const emptyPrompt = emptyCardPrompt(a, me, activeName, cardsOnTop);
	const duelIds: Array<string> = a.duel ? [...a.duel] : [];
	const duelKey = [...duelIds].sort().join(":") + (duelIds.length ? ":" + a.turn : "");
	if (duelKey !== lastDuel) {
		if (duelTimer) {
			clearTimeout(duelTimer);
			duelTimer = undefined;
		}
		lastDuel = duelKey;
		visibleDuel = "";
		if (duelKey) {
			duelTimer = setTimeout(() => {
				if (lastDuel !== duelKey) {
					return;
				}
				visibleDuel = duelKey;
				if (duelIds.includes(me)) {
					navigator.vibrate?.([180, 60, 180]);
				}
				renderBoard(a, room, me, online);
			}, 1000);
		}
	}
	const clashVisible = !!duelKey && visibleDuel === duelKey;

	get("anomiaTurn").textContent =
		a.phase === "finished"
			? "中央牌堆已抽完"
			: a.phase === "duel"
				? a.chain
					? "連鎖中！請口頭搶答"
					: "對決進行中，請口頭搶答"
				: cardsOnTop === 0 && a.players.findIndex((player) => player.id === a.active) === 0
					? a.active === me
						? "從你開始翻牌"
						: `從${activeName}開始`
					: cardsOnTop === 1 && a.players.findIndex((player) => player.id === a.active) === 1
						? a.active === me
							? "換你翻牌"
							: `換${activeName}翻牌`
						: a.active === me
							? "輪到你翻牌"
							: `等待 ${activeName} 翻牌`;
	get("anomiaOwnCard").replaceChildren(cardView(mine?.top ?? null, true, emptyPrompt));
	const draw = get<HTMLButtonElement>("anomiaDraw");
	draw.hidden = a.phase !== "play";
	draw.disabled = !online || a.phase !== "play" || a.active !== me;
	const drawCard = () => {
		if (online && a.phase === "play" && a.active === me) {
			send({ type: "anomiaDraw", turn: a.turn });
		}
	};
	draw.onclick = drawCard;
	const tableCard = get("anomiaTableCard");
	tableCard.ondblclick = () => {
		if (Date.now() - lastTouchDrawAt > 800) {
			drawCard();
		}
	};
	tableCard.onpointerup = (event) => {
		if (event.pointerType === "mouse" || !event.isPrimary) {
			return;
		}
		const now = Date.now();
		if (lastTouchTapAt && now - lastTouchTapAt <= 500) {
			lastTouchTapAt = 0;
			lastTouchDrawAt = now;
			drawCard();
		} else {
			lastTouchTapAt = now;
		}
	};
	get("anomiaDeck").textContent =
		`中央牌堆剩餘 ${a.drawCount} 張 · ${a.symbolCount} 種配對符號` +
		(a.wildcards ? " · 含變色牌" : "");

	const duel = get("anomiaDuel");
	duel.hidden = a.phase !== "duel";
	duel.classList.toggle("cascade", !!a.chain);
	const outcomes = get("anomiaOutcomes");
	outcomes.replaceChildren();
	if (a.duel) {
		const [firstId, secondId] = a.duel;
		const first = room.players.find((player) => player.id === firstId)?.name ?? "玩家";
		const second = room.players.find((player) => player.id === secondId)?.name ?? "玩家";
		if (a.duel.includes(me)) {
			const opponent = a.duel[0] === me ? a.duel[1] : a.duel[0];
			for (const [label, winner] of [
				["我贏了", me],
				["我輸了", opponent],
			]) {
				const button = document.createElement("button");
				button.textContent = label;
				button.disabled = !online;
				button.hidden = !clashVisible;
				button.onclick = () => confirmOutcome(a, me, winner);
				outcomes.append(button);
			}
		} else {
			const waiting = document.createElement("p");
			waiting.textContent = `等待 ${first} 與 ${second} 判定勝負。`;
			outcomes.append(waiting);
		}
	}

	get("anomiaPlayers").replaceChildren(
		...players.map((player) => {
			const member = room.players.find((candidate) => candidate.id === player.id);
			const panel = document.createElement("article");
			panel.className = "anomia-player";
			if (clashVisible && duelIds.includes(player.id)) {
				panel.classList.add("dueling");
			}
			if (player.id === me) {
				panel.classList.add("self");
			}
			const heading = document.createElement("h4");
			heading.append(
				makeAvatar(member?.avatar),
				(member?.name ?? "已離開") + (player.id === me ? "（你）" : ""),
			);
			const score = document.createElement("small");
			score.textContent = `得分 ${player.won}`;
			heading.append(score);
			panel.append(heading, cardView(player.top, false, emptyPrompt));
			if (!member?.online) {
				const offline = document.createElement("small");
				offline.className = "offline";
				offline.textContent = "暫離";
				panel.append(offline);
			}
			return panel;
		}),
	);
	const results = get("anomiaResults");
	results.hidden = a.phase !== "finished";
	const tableResults = get("anomiaTableResults");
	tableResults.hidden = a.mode !== "table" || a.phase !== "finished";
	if (a.phase === "finished") {
		drawRanking(a, room, me);
		if (a.mode === "table") {
			drawRanking(a, room, me, get("anomiaTableWinners"), get("anomiaTableScores"));
		}
	}
	renderTable(a, me, online, clashVisible, emptyPrompt);
}

function confirmOutcome(a: Anomia, me: string, winner: string) {
	if (window.confirm(winner === me ? "確定你贏了嗎？" : "確定你輸了嗎？")) {
		send({ type: "anomiaResult", turn: a.turn, winner });
	}
}

function createTableFace(card: AnomiaCard | null, topic: string) {
	const face = document.createElement("div");
	face.className = "anomia-table-face";
	const top = document.createElement("strong");
	top.className = "anomia-table-top";
	top.textContent = topic;
	const symbol = document.createElement("div");
	symbol.className = "anomia-table-symbol";
	if (card) {
		symbol.append(cardView(card, true));
	}
	const bottom = document.createElement("strong");
	bottom.className = "anomia-table-bottom";
	bottom.textContent = topic;
	face.append(top, symbol, bottom);
	return face;
}

function renderTableCard(a: Anomia, card: AnomiaCard | null, topic: string) {
	const stage = get("anomiaTableCard");
	const signature = JSON.stringify([card, topic]);
	const current =
		stage.querySelector(".anomia-table-face.anomia-current") ?? stage.lastElementChild;
	if (signature !== previousTableCardSignature) {
		const incoming = createTableFace(card, topic);
		const draw =
			!!card &&
			previousTableDrawCount !== undefined &&
			a.drawCount < previousTableDrawCount &&
			previousTablePhase !== "duel";
		const outgoing = !!current && previousTablePhase === "duel";
		if (previousTableCardSignature === undefined) {
			incoming.classList.add("anomia-current");
			stage.replaceChildren(incoming);
		} else if (draw) {
			current?.classList.remove("anomia-current");
			incoming.classList.add("anomia-current", "anomia-deal-in");
			stage.append(incoming);
			incoming.addEventListener(
				"animationend",
				() => {
					current?.remove();
					incoming.classList.remove("anomia-deal-in");
				},
				{ once: true },
			);
		} else if (outgoing) {
			incoming.classList.add("anomia-current");
			stage.insertBefore(incoming, current);
			current.classList.remove("anomia-current");
			current.classList.add("anomia-slide-out");
			current.addEventListener("animationend", () => current.remove(), { once: true });
		} else {
			incoming.classList.add("anomia-current");
			stage.replaceChildren(incoming);
		}
		previousTableCardSignature = signature;
	}
	previousTableDrawCount = a.drawCount;
	previousTablePhase = a.phase;
}

function renderTable(
	a: Anomia,
	me: string,
	online: boolean,
	clashVisible: boolean,
	emptyPrompt: string,
) {
	const mine = a.players.find((player) => player.id === me);
	const own = mine?.top ?? null;
	const duel = a.duel;
	const clashing = !!duel?.includes(me);
	const topic = own ? (own.wild ? "變色牌" : (own.topic ?? "")) : emptyPrompt;
	const stage = get("anomiaTableCard");
	stage.hidden = a.phase === "finished";
	stage.classList.toggle("clash", clashing && clashVisible);
	renderTableCard(a, own, topic);
	stage
		.querySelector(".anomia-table-face.anomia-current .anomia-table-symbol")
		?.classList.toggle("shake", clashing && clashVisible);
	const score = mine?.won ?? 0;
	const scoreValue = get("anomiaTableScoreValue");
	scoreValue.textContent = String(score);
	if (previousTableScore !== undefined && score > previousTableScore) {
		scoreValue.classList.remove("anomia-score-gain");
		void scoreValue.offsetWidth;
		scoreValue.classList.add("anomia-score-gain");
		scoreValue.addEventListener(
			"animationend",
			() => scoreValue.classList.remove("anomia-score-gain"),
			{ once: true },
		);
	}
	previousTableScore = score;
	get("anomiaTableRemaining").textContent = `還剩 ${a.drawCount} 題`;

	const controls = get("anomiaTableControls");
	controls.hidden = a.phase === "finished";
	const draw = get<HTMLButtonElement>("anomiaTableDraw");
	draw.hidden = a.phase !== "play";
	draw.disabled = !online || a.phase !== "play" || a.active !== me;
	draw.onclick = () => send({ type: "anomiaDraw", turn: a.turn });
	const win = get<HTMLButtonElement>("anomiaTableWin");
	const lose = get<HTMLButtonElement>("anomiaTableLose");
	win.hidden = !clashing || !clashVisible;
	lose.hidden = !clashing || !clashVisible;
	win.disabled = !online;
	lose.disabled = !online;
	win.onclick = () => confirmOutcome(a, me, me);
	lose.onclick = () => {
		if (duel) {
			confirmOutcome(a, me, duel.find((id) => id !== me) ?? "");
		}
	};
}
