import { renderPlayerOrder } from "./playerOrder";
import { fitEnglish, languagePicker, renderTopic } from "./languages";
import { createTopicFilters } from "./topicFilters";
import { avatar as makeAvatar } from "./avatar";
import { anomiaQuestionCounts } from "../src/protocol";
import type { Anomia, AnomiaCard, Snapshot } from "../src/protocol";
import { send } from "./connection";

function get<T extends HTMLElement = HTMLElement>(id: string) {
	const element = document.querySelector<T>("#" + id);
	if (!element) {
		throw new Error("Missing element " + id);
	}
	return element;
}

const dealMs = 420;
const growMs = 1000;
get("anomiaGame").style.setProperty("--deal-time", dealMs + "ms");
get("anomiaGame").style.setProperty("--grow-time", growMs + "ms");
let finishingTurn = "";
let completedTurn = "";
let previousActive: string | undefined;
let lastDuel = "";
let visibleDuel = "";

let lastTouchTapAt = 0;
let lastTouchDrawAt = 0;
let previousTableCardSignature: string | undefined;
let previousTableDrawCount: number | undefined;
let previousTablePhase: Anomia["phase"] | undefined;
let previousTableScore: number | undefined;
const settings = get<HTMLFormElement>("anomiaSettings");
const language = languagePicker(get("anomiaLanguage"));
function selectedMode() {
	return get<HTMLInputElement>("tableMode").checked ? "table" : "online";
}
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
	const count = questions.valueAsNumber;
	const cards = count + (wildcards.checked ? Math.round(count * 0.1) : 0);
	get("anomiaDuration").textContent =
		`預估時間約 ${Math.round((cards * 5) / 60)}～${Math.ceil((cards * 8) / 60)} 分鐘`;
}

function updatePlayerOrder(room: Snapshot) {
	const ids = room.players.map((player) => player.id);
	playerOrder = [
		...playerOrder.filter((id) => ids.includes(id)),
		...ids.filter((id) => !playerOrder.includes(id)),
	];
	const order = get("anomiaPlayerOrder");
	order.hidden = selectedMode() !== "table";
	renderPlayerOrder(room, playerOrder, get("anomiaPlayerOrderList"), dialog);
}

function updateSettings(room: Snapshot, online: boolean, host: boolean) {
	const start = get<HTMLButtonElement>("anomiaStart");
	updatePlayerOrder(room);
	const counts = room.anomiaTopicCounts;
	if (!counts) {
		start.disabled = true;
		return;
	}
	const amounts = counts[language.value];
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
		selectedMode() === "table" ? "桌上玩" : "線上玩",
		language.summary(),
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
		get<HTMLInputElement>(saved.mode === "table" ? "tableMode" : "onlineMode").checked = true;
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
		mode: selectedMode(),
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
	{
		color: "#ff8fa3",
		colorName: "粉紅色",
		outline: "M0 50a50 50 0 1 0 100 0a50 50 0 1 0-100 0Z",
		face: "smile",
		pose: "translate(50 50) scale(1)",
		name: "圓形",
	},
	{
		color: "#ffb366",
		colorName: "橘色",
		outline: "M50 0 100 100 0 100Z",
		face: "happy",
		pose: "translate(50 69) scale(0.94)",
		name: "三角形",
	},
	{
		color: "#ffe066",
		colorName: "黃色",
		outline: "M0 0 100 0 100 100 0 100Z",
		face: "sleepy",
		pose: "translate(50 50) scale(1)",
		name: "正方形",
	},
	{
		color: "#a7d676",
		colorName: "草綠色",
		outline: "M50 0 100 50 50 100 0 50Z",
		face: "cat",
		pose: "translate(50 50) scale(1)",
		name: "菱形",
	},
	{
		color: "#72d6a0",
		colorName: "薄荷綠",
		outline: "M50 0 100 38 81 100 19 100 0 38Z",
		face: "laugh",
		pose: "translate(50 55) scale(1)",
		name: "五邊形",
	},
	{
		color: "#70d6d0",
		colorName: "青綠色",
		outline: "M25 0 75 0 100 50 75 100 25 100 0 50Z",
		face: "wink",
		pose: "translate(50 50) scale(1)",
		name: "六邊形",
	},
	{
		color: "#77bde8",
		colorName: "天藍色",
		outline: "M0 100V50a50 50 0 0 1 100 0v50Z",
		face: "wide",
		pose: "translate(50 52) scale(1)",
		name: "指甲形",
	},
	{
		color: "#9aa9ff",
		colorName: "藍紫色",
		outline: "M30 0 70 0 100 30 100 70 70 100 30 100 0 70 0 30Z",
		face: "nervous",
		pose: "translate(50 50) scale(1)",
		name: "八邊形",
	},
	{
		color: "#b19cff",
		colorName: "紫色",
		outline: "M50 0 62 35 100 35 69 57 80 100 50 72 20 100 31 57 0 35 38 35Z",
		face: "smile",
		pose: "translate(50 50) scale(0.72)",
		name: "星形",
	},
	{
		color: "#e99bd2",
		colorName: "粉紫色",
		outline: "M25 0 100 0 75 100 0 100Z",
		face: "happy",
		pose: "translate(50 50) scale(1)",
		name: "平行四邊形",
	},
	{
		color: "#d5a77d",
		colorName: "棕色",
		outline: "M35 0 65 0 65 35 100 35 100 65 65 65 65 100 35 100 35 65 0 65 1 35 35 35Z",
		face: "sleepy",
		pose: "translate(50 50) scale(1)",
		name: "十字形",
	},
	{
		color: "#adb5bd",
		colorName: "灰色",
		outline: "M1 12 51 12 99 50 51 88 1 88 49 50Z",
		face: "cat",
		pose: "translate(67 50) scale(0.65)",
		name: "箭頭形",
	},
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
	symbols.append(...card.symbols.map(symbolView));
	if (card.wild) {
		symbols.firstElementChild?.after("=");
	}
	cardElement.append(symbols);
	const topic = document.createElement("strong");
	topic.classList.toggle("multilingual", !!card.topic?.includes("\n"));
	renderTopic(topic, card.wild ? "變色牌" : (card.topic ?? ""), setupRoom?.anomia?.language);
	cardElement.append(topic);
	return cardElement;
}

// Each face is centered at the origin in the same coordinate system as its outline.
const dots = "M-18 -5v1M18 -5v1";
const smile = "M-8 3Q0 15 8 3";
const expressions = {
	smile: dots + smile,
	happy: "M-23 -3q5 -9 10 0M13 -3q5 -9 10 0" + smile,
	sleepy: "M-23 -4h10M13 -4h10" + smile,
	cat: dots + "M-10 3q5 11 10 0q5 11 10 0",
	laugh: "M-18 -9v8M18 -9v8M-10 2Q0 20 10 2Z",
	wink: "M-18 -9v8M21 -10l-10 5 10 5" + smile,
	wide: "M-24 -4a6 6 0 1 0 12 0a6 6 0 1 0-12 0M12 -4a6 6 0 1 0 12 0a6 6 0 1 0-12 0" + smile,
	nervous: dots + "M-10 6q2.5 -6 5 0t5 0t5 0t5 0",
};

function symbolView(symbol: number) {
	const style = symbolStyles[symbol];
	const ns = "http://www.w3.org/2000/svg";
	const token = document.createElementNS(ns, "svg");
	token.classList.add("anomia-symbol");
	token.setAttribute("viewBox", "0 0 100 100");
	token.setAttribute("role", "img");
	token.setAttribute("aria-label", `${style.colorName}，${style.name}`);
	const outline = document.createElementNS(ns, "path");
	outline.setAttribute("d", style.outline);
	outline.setAttribute("fill", style.color);
	const face = document.createElementNS(ns, "path");
	face.setAttribute("d", expressions[style.face]);
	face.setAttribute("transform", style.pose);
	face.setAttribute("fill", style.face === "laugh" ? "white" : "none");
	face.setAttribute("stroke", "currentColor");
	face.setAttribute("stroke-width", "4.5");
	face.setAttribute("stroke-linecap", "round");
	face.setAttribute("stroke-linejoin", "round");
	token.append(outline, face);
	return token;
}

let pendingBanner = "";
function renderWildBanner(id: string, pair: [number, number] | undefined) {
	const banner = get(id);
	const key = pair?.join("-") ?? "";
	banner.hidden = false;
	banner.style.visibility = pair ? "visible" : "hidden";
	if (banner.dataset.pair === key) {
		return;
	}
	banner.dataset.pair = key;
	const previous = banner.querySelector<HTMLElement>(".wild-pair:not(.outgoing)");
	banner.replaceChildren();
	if (!pair) {
		return;
	}
	const row = document.createElement("div");
	row.className = "wild-pair";
	const label = document.createElement("strong");
	label.textContent = "目前變色牌";
	const symbols = document.createElement("div");
	symbols.className = "anomia-wild-symbols";
	symbols.append(symbolView(pair[0]), "=", symbolView(pair[1]));
	row.append(label, symbols);
	banner.append(row);
	if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
		return;
	}
	const exitMs = 180;
	if (previous) {
		previous.getAnimations().forEach((animation) => animation.cancel());
		previous.classList.add("outgoing");
		previous.setAttribute("aria-hidden", "true");
		banner.append(previous);
		const exit = previous.animate(
			[
				{ transform: "translateY(0)", opacity: 1 },
				{ transform: "translateY(-110%)", opacity: 0 },
			],
			{ duration: exitMs, easing: "ease-in", fill: "forwards" },
		);
		exit.onfinish = () => previous.remove();
	}
	row.animate(
		[
			{ transform: "translateY(-110%)", opacity: 0 },
			{ transform: "translateY(3px)", opacity: 1, offset: 0.78 },
			{ transform: "translateY(0)", opacity: 1 },
		],
		{ delay: previous ? exitMs : 0, duration: 320, easing: "ease-out", fill: "backwards" },
	);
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
	if (cardsOnTop === 0) {
		return a.active === me ? "從你開始翻牌" : `從${activeName}開始`;
	}
	if (cardsOnTop === 1) {
		return a.active === me ? "換你翻牌" : `換${activeName}翻牌`;
	}
	return "目前無牌";
}

export function renderAnomia(room: Snapshot, me: string, online: boolean) {
	const root = get("anomia");
	root.hidden = room.game !== "word-turn";
	if (!room.anomia) {
		finishingTurn = completedTurn = lastDuel = visibleDuel = pendingBanner = "";
		previousActive = undefined;
	}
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
	const tableLeave = get<HTMLButtonElement>("anomiaTableLeave");
	tableLeave.hidden = match?.phase === "finished";
	const prepared = !!room.players.find((player) => player.id === me)?.ready;
	const ready = get<HTMLButtonElement>("anomiaReady");
	ready.hidden = host || !!match;
	ready.disabled = !online;
	ready.textContent = prepared ? "取消準備" : "準備";
	ready.classList.toggle("prepared", prepared);
	ready.onclick = () => send({ type: "ready", ready: !prepared });

	if (!match) {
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
				mode: selectedMode(),
				playerOrder:
					selectedMode() === "table"
						? [...playerOrder]
						: (setupRoom?.players.map((player) => player.id) ?? []),
				language: language.value,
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

function displayedCard(a: Anomia, me: string) {
	if (a.pendingWild && a.active === me && !a.duel?.includes(me)) {
		return a.pendingWild;
	}
	return a.players.find((p) => p.id === me)?.top ?? null;
}
function renderBoard(a: Anomia, room: Snapshot, me: string, online: boolean) {
	setTableMode(a.mode === "table");
	const players = a.players;

	const activeName = room.players.find((player) => player.id === a.active)?.name ?? "玩家";
	const cardsOnTop =
		players.filter((player) => player.top !== null).length + Number(!!a.pendingWild);
	const emptyPrompt = emptyCardPrompt(a, me, activeName, cardsOnTop);
	const finished = a.phase === "finished";
	const pair = finished ? undefined : a.wildPair;

	const dealt = previousTableDrawCount !== undefined && a.drawCount < previousTableDrawCount;
	const drawer = dealt ? previousActive : undefined;
	previousActive = a.active;
	const wasDuel = previousTablePhase === "duel";
	const duelIds: Array<string> = a.duel ? [...a.duel] : [];
	const duelKey = a.tiebreak
		? ""
		: [...duelIds].sort().join(":") + (duelIds.length ? ":" + a.turn : "");
	const newDuel = duelKey !== lastDuel;
	if (newDuel) {
		lastDuel = duelKey;
		visibleDuel = "";
	}
	const clashVisible = !!a.tiebreak || (!!duelKey && visibleDuel === duelKey);

	get("anomiaTurn").textContent = a.tiebreak
		? "平手加賽"
		: a.phase === "finished"
			? "中央牌堆已抽完"
			: a.phase === "duel"
				? a.chain
					? "連鎖中！請口頭搶答"
					: "對決進行中，請口頭搶答"
				: cardsOnTop === 0
					? a.active === me
						? "從你開始翻牌"
						: `從${activeName}開始`
					: cardsOnTop === 1
						? a.active === me
							? "換你翻牌"
							: `換${activeName}翻牌`
						: a.active === me
							? "輪到你翻牌"
							: `等待 ${activeName} 翻牌`;
	get("anomiaOwnCard").replaceChildren(cardView(displayedCard(a, me), true, emptyPrompt));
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
	get("anomiaDuelTitle").textContent = a.tiebreak
		? "兩人搶答同一題，先答對的人獲勝！"
		: "撞圖對決！口頭搶答後，由一方確認勝負。";
	renderTiebreak(get("anomiaOnlineTie"), a, me, online);
	const outcomes = get("anomiaOutcomes");
	outcomes.replaceChildren();
	if (a.duel) {
		const [firstId, secondId] = a.duel;
		const first = room.players.find((player) => player.id === firstId)?.name ?? "玩家";
		const second = room.players.find((player) => player.id === secondId)?.name ?? "玩家";
		if (a.duel.includes(me)) {
			const button = document.createElement("button");
			button.textContent = "我贏了";
			button.disabled = !online || (!!a.tiebreak && !a.tiebreak.revealed);
			button.hidden = !clashVisible;
			button.onclick = () => confirmOutcome(a, me);
			const tie = document.createElement("button");
			tie.textContent = "平手";
			tie.hidden = !clashVisible;
			tie.disabled = button.disabled;
			tie.onclick = () => confirmTie(a);
			outcomes.append(tie, button);
		} else if (!a.tiebreak || a.tiebreak.revealed) {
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
	if (a.mode === "online") {
		fitEnglish(get("anomiaOwnCard"));
		fitEnglish(get("anomiaPlayers"));
	}
	const results = get("anomiaResults");
	results.hidden = !finished || completedTurn !== a.turn;
	const tableResults = get("anomiaTableResults");
	tableResults.hidden = a.mode !== "table" || results.hidden;
	if (a.phase === "finished") {
		drawRanking(a, room, me);
		if (a.mode === "table") {
			drawRanking(a, room, me, get("anomiaTableWinners"), get("anomiaTableScores"));
		}
	}
	renderTable(a, me, online, clashVisible, emptyPrompt);
	const updateBanner = () => {
		pendingBanner = "";
		renderWildBanner("anomiaWildBanner", pair);
		renderWildBanner("anomiaTableWildBanner", pair);
	};
	if (
		dealt &&
		a.pendingWild &&
		a.mode === "table" &&
		!matchMedia("(prefers-reduced-motion: reduce)").matches
	) {
		pendingBanner = a.turn;
		const animation = get("anomiaTableCard").querySelector(".anomia-deal-in")?.getAnimations()[0];
		void (animation?.finished ?? delay(dealMs))
			.catch(() => {})
			.then(() => {
				if (pendingBanner === a.turn) {
					updateBanner();
				}
			});
	} else if (pendingBanner !== a.turn) {
		updateBanner();
	}
	if (a.mode === "online" && drawer && !a.pendingWild) {
		const panel = get("anomiaPlayers").children[players.findIndex((p) => p.id === drawer)];
		panel?.querySelector(".anomia-symbols")?.classList.add("anomia-grow");
		if (drawer === me) {
			get("anomiaOwnCard").querySelector(".anomia-symbols")?.classList.add("anomia-grow");
		}
	}
	if (newDuel && duelKey) {
		void afterCardAnimations(growMs + (dealt && a.mode === "table" ? dealMs : 0)).then(() => {
			if (lastDuel !== duelKey || setupRoom?.anomia?.turn !== a.turn) {
				return;
			}
			visibleDuel = duelKey;
			if (duelIds.includes(me)) {
				navigator.vibrate?.([65, 38, 65, 38, 65]);
			}
			renderBoard(setupRoom.anomia, setupRoom, me, setupOnline);
		});
	}
	if (finished && finishingTurn !== a.turn) {
		finishingTurn = a.turn;
		const minimum = dealt
			? growMs + (a.mode === "table" ? dealMs : 0)
			: wasDuel && a.mode === "table"
				? 720
				: 0;
		void finishAfterAnimations(a.turn, minimum);
	}
}

function delay(ms: number) {
	return new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});
}

async function afterCardAnimations(minimum: number) {
	const animations = get("anomiaGame").getAnimations({ subtree: true });
	await Promise.allSettled([...animations.map((animation) => animation.finished), delay(minimum)]);
}

async function finishAfterAnimations(turn: string, minimum: number) {
	await afterCardAnimations(minimum);
	await delay(1000);
	if (finishingTurn !== turn || setupRoom?.anomia?.turn !== turn) {
		return;
	}
	completedTurn = turn;
	const table = setupRoom.anomia.mode === "table";
	get("anomiaTableCard").hidden = true;
	get("anomiaTableControls").hidden = true;
	get("anomiaResults").hidden = table;
	get("anomiaTableResults").hidden = !table;
}

function confirmTie(a: Anomia) {
	if (window.confirm("確定平手，進入加賽嗎？")) {
		send({ type: "anomiaTie", turn: a.turn });
	}
}

function renderTiebreak(panel: HTMLElement, a: Anomia, me: string, online: boolean) {
	const tie = a.tiebreak;
	panel.hidden = !tie || (tie.revealed ? !tie.topic : tie.drawer !== me && !a.duel?.includes(me));
	panel.replaceChildren();
	if (!tie || panel.hidden) {
		return;
	}
	panel.classList.toggle("revealed", !!tie.topic);
	if (tie.topic) {
		const face = createTableFace(null, tie.topic);
		face.classList.add("anomia-current");
		const label = face.querySelector(".anomia-table-symbol");
		if (label) {
			label.textContent = "平手加賽";
		}
		panel.append(face);
		fitFace(panel);
	} else if (tie.drawer === me || (!tie.drawer && a.duel?.includes(me))) {
		const reveal = document.createElement("button");
		reveal.className = "primary";
		reveal.textContent = "翻開加賽題";
		reveal.disabled = !online;
		reveal.onclick = () => send({ type: "anomiaTieDraw", turn: a.turn });
		panel.append(reveal);
	} else {
		const name = setupRoom?.players.find((p) => p.id === tie.drawer)?.name ?? "其他玩家";
		panel.textContent = `等待「${name}」翻開加賽題`;
	}
}

function confirmOutcome(a: Anomia, me: string) {
	if (window.confirm("確定你贏了嗎？")) {
		send({ type: "anomiaResult", turn: a.turn, winner: me });
	}
}

function createTableFace(card: AnomiaCard | null, topic: string) {
	const face = document.createElement("div");
	face.className = "anomia-table-face";
	face.dataset.lines = String(topic.split("\n").length);
	const top = document.createElement("strong");
	top.className = "anomia-table-top";
	renderTopic(top, topic, setupRoom?.anomia?.language);
	const symbol = document.createElement("div");
	symbol.className = "anomia-table-symbol";
	if (card) {
		symbol.append(cardView(card, true));
	}
	const bottom = document.createElement("strong");
	bottom.className = "anomia-table-bottom";
	renderTopic(bottom, topic, setupRoom?.anomia?.language);
	face.append(top, symbol, bottom);
	return face;
}

// Use the taller of the two text blocks to fit both reading directions.
function fitFace(stage: HTMLElement) {
	const face = stage.querySelector<HTMLElement>(".anomia-current");
	if (
		!face ||
		!stage.clientHeight ||
		(face.dataset.lines === "1" && !stage.classList.contains("anomia-tiebreak"))
	) {
		return;
	}
	const labels = face.querySelectorAll<HTMLElement>(".anomia-table-top, .anomia-table-bottom");
	const symbol = face.querySelector<HTMLElement>(".anomia-table-symbol");
	const available = (face.clientHeight - (symbol?.offsetHeight ?? 0) - 8) / 2 - 6;
	const english = face.querySelector(".topic-english");
	const maxSize = Math.min(88, Math.floor(face.clientWidth * 0.16));
	function fit(property: string, minimum: number, maximum: number) {
		let low = minimum,
			high = maximum;
		while (low < high) {
			const size = Math.ceil((low + high) / 2);
			face?.style.setProperty(property, size + "px");
			if (
				Array.from(labels).every(
					(label) =>
						label.offsetHeight <= available && label.scrollWidth <= (face?.clientWidth ?? 0) - 16,
				)
			) {
				low = size;
			} else {
				high = size - 1;
			}
		}
		face?.style.setProperty(property, low + "px");
		return low;
	}
	// Reserve one line irrespective of English length when sizing the Chinese text.
	face.style.removeProperty("--english-size");
	face.classList.toggle("measuring", !!english);
	const chinese = fit("--topic-size", 10, maxSize);
	face.classList.remove("measuring");
	if (english) {
		fit("--english-size", Math.min(chinese, Math.max(10, Math.floor(chinese * 0.48))), chinese);
	}
}
window.addEventListener("resize", () => {
	fitEnglish(get("anomiaOwnCard"));
	fitEnglish(get("anomiaPlayers"));
});
function fitTableText() {
	fitFace(get("anomiaTableCard"));
}
for (const id of ["anomiaTableCard", "anomiaTableTiebreak", "anomiaOnlineTie"]) {
	const stage = get(id);
	new ResizeObserver(() => fitFace(stage)).observe(stage);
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
			if (!card.wild) {
				incoming.querySelector(".anomia-symbols")?.classList.add("anomia-grow");
				incoming.style.setProperty("--grow-delay", dealMs + "ms");
			}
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
		fitTableText();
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
	const own = displayedCard(a, me);
	const duel = a.duel;
	const clashing = !!duel?.includes(me);
	const topic = own ? (own.wild ? "變色牌" : (own.topic ?? "")) : emptyPrompt;
	const stage = get("anomiaTableCard");
	renderTiebreak(get("anomiaTableTiebreak"), a, me, online);
	stage.hidden = completedTurn === a.turn;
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
	get("anomiaTableRemaining").textContent = `還剩 ${a.drawCount} 張`;

	const controls = get("anomiaTableControls");
	controls.hidden = completedTurn === a.turn;
	const draw = get<HTMLButtonElement>("anomiaTableDraw");
	draw.hidden = a.phase !== "play";
	draw.disabled = !online || a.phase !== "play" || a.active !== me;
	draw.onclick = () => send({ type: "anomiaDraw", turn: a.turn });
	const win = get<HTMLButtonElement>("anomiaTableWin");
	win.hidden = !clashing || !clashVisible;
	win.disabled = !online || (!!a.tiebreak && !a.tiebreak.revealed);
	win.onclick = () => confirmOutcome(a, me);
	const tie = get<HTMLButtonElement>("anomiaTableTie");
	tie.hidden = win.hidden;
	tie.disabled = win.disabled;
	tie.onclick = () => confirmTie(a);
}
