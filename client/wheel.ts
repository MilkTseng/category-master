import { avatar as makeAvatar } from "./avatar";
import { revealMs, rows, categories, breadths } from "../src/protocol";
import type { Snapshot, Answer, Wheel } from "../src/protocol";
import { send } from "./connection";

function get<T extends HTMLElement = HTMLElement>(id: string) {
	const element = document.querySelector<T>("#" + id);
	if (!element) {
		throw new Error("Missing element " + id);
	}
	return element;
}
const settings = get<HTMLFormElement>("settings");
const input = get<HTMLInputElement>("answer");

let timer: number | undefined;
let turn = "";

for (const key of ["seconds", "rounds"]) {
	const slider = get<HTMLInputElement>(key);
	const ticks = get(key + "Ticks");
	for (let n = Number(slider.min); n <= Number(slider.max); n += Number(slider.step)) {
		const tick = document.createElement("i");
		tick.textContent = String(n);
		ticks.append(tick);
	}
	const refresh = () => {
		for (const tick of ticks.children) {
			tick.classList.toggle("current", tick.textContent === slider.value);
		}
		const label = slider.value + (key === "seconds" ? " 秒" : " 局");
		get<HTMLOutputElement>(key + "Value").value = label;
		slider.setAttribute("aria-valuetext", label);
	};
	slider.oninput = refresh;
	refresh();
}

const language = get<HTMLSelectElement>("language");
const topicFilters = categories.flatMap((category) => {
	const group = document.createElement("fieldset");
	const legend = document.createElement("legend");
	legend.textContent = category;
	group.append(legend);
	get("filters").append(group);
	return breadths.map((breadth) => {
		const label = document.createElement("label");
		const box = document.createElement("input");
		box.type = "checkbox";
		box.value = category + breadth;
		box.checked = category === "一般主題" && (breadth === "廣泛" || breadth === "中等");
		label.append(box, breadth);
		group.append(label);
		return { label, box, breadth };
	});
});
function selectedFilters() {
	return topicFilters.filter(({ box }) => box.checked && !box.disabled).map(({ box }) => box.value);
}
const dialog = get<HTMLDialogElement>("settingsDialog");
const seconds = get<HTMLInputElement>("seconds");
const rounds = get<HTMLInputElement>("rounds");
function summary() {
	get("configSummary").textContent = [
		language.value === "zh" ? "中文" : "英文",
		seconds.value + " 秒",
		rounds.value + " 局",
	].join(" · ");
}
get("openSettings").onclick = () => {
	const saved = [language.value, seconds.value, rounds.value];
	const checked = topicFilters.map(({ box }) =>
		box.disabled ? box.dataset.selected === "true" : box.checked,
	);
	const cancel = () => {
		[language.value, seconds.value, rounds.value] = saved;
		topicFilters.forEach(({ box }, i) => {
			box.disabled = false;
			box.checked = checked[i];
		});
		for (const slider of [seconds, rounds]) {
			slider.dispatchEvent(new Event("input", { bubbles: true }));
		}
		dialog.close();
	};
	get("cancelSettings").onclick = cancel;
	dialog.oncancel = (event) => {
		event.preventDefault();
		cancel();
	};
	dialog.showModal();
	dialog.scrollTop = 0;
};
function configure(room: Snapshot, online: boolean, count: number) {
	const counts = room.topicCounts;
	if (!counts) {
		return;
	}
	const update = () => {
		const amounts = language.value === "zh" ? counts.zh : counts.en;
		for (const { box, label, breadth } of topicFilters) {
			const empty = !amounts[box.value];
			label.hidden = empty && breadth === "未分類";
			if (empty && !box.disabled) {
				box.dataset.selected = String(box.checked);
				box.checked = false;
			} else if (!empty && box.disabled) {
				box.checked = box.dataset.selected === "true";
			}
			box.disabled = empty;
			label.title = empty ? "尚無可用題目" : amounts[box.value] + " 題";
		}
		const total = selectedFilters().reduce((sum, key) => sum + amounts[key], 0);
		const enough = total >= get<HTMLInputElement>("rounds").valueAsNumber;
		get("selection").textContent =
			total === 0
				? "請至少選一個可用分類"
				: enough
					? "已選 " + total + " 題"
					: "僅 " + total + " 題，請增加分類或減少局數";
		get<HTMLButtonElement>("applySettings").disabled = !enough;
		const start = get<HTMLButtonElement>("start");
		const pending = room.players.slice(1).filter((p) => !p.online || !p.ready).length;
		start.disabled = !online || count < 2 || !enough || pending > 0;
		start.textContent =
			room.players.length < 2
				? "等待第 2 位玩家加入"
				: pending
					? "等待 " + pending + " 位玩家準備"
					: "開始遊戲";
	};
	settings.oninput = update;
	update();
}
settings.onsubmit = (event) => {
	event.preventDefault();
	if (get<HTMLButtonElement>("applySettings").disabled) {
		return;
	}
	summary();
	dialog.close();
};
get("start").onclick = () => {
	if (get<HTMLButtonElement>("start").disabled) {
		return;
	}
	send({
		type: "start",
		filters: selectedFilters(),
		language: language.value === "zh" ? "zh" : "en",
		seconds: get<HTMLInputElement>("seconds").valueAsNumber,
		rounds: get<HTMLInputElement>("rounds").valueAsNumber,
	});
};
export function renderWheel(room: Snapshot, me: string, online: boolean) {
	window.clearInterval(timer);
	if (room.wheel?.phase !== "intro") {
		clearIntro();
	}
	const w = room.wheel;
	const host = me === room.host;
	const count = room.players.filter((p) => p.online).length;
	const done = w?.phase === "finished";
	const setup = host && !w && room.game === "letter-wheel";
	get("hostActions").hidden = !setup;
	if (!setup && dialog.open) {
		dialog.close();
	}
	if (setup) {
		if (!dialog.open) {
			summary();
		}
		configure(room, online, count);
	}
	get("board").hidden = !w || done;
	get("results").hidden = !done;
	const ready = get<HTMLButtonElement>("ready");
	const prepared = !!room.players.find((p) => p.id === me)?.ready;
	ready.hidden = host || !!w || room.game !== "letter-wheel";
	ready.disabled = !online;
	ready.textContent = prepared ? "取消準備" : "準備";
	ready.classList.toggle("prepared", prepared);
	ready.onclick = () => send({ type: "ready", ready: !prepared });
	get("instructions").hidden = !!w;
	get("instructions").textContent = host
		? "輪流口答，點首音就會傳出炸彈。超時者以外每人得 1 分。"
		: prepared
			? "已準備，等待房主開始遊戲…"
			: "準備好後，請按「準備」。";

	if (!w) {
		turn = "";
		previousHolder = "";
		return;
	}
	const name = (id: string) => room.players.find((p) => p.id === id)?.name ?? "已離開";
	const describe = (a: Answer) => name(a.id) + " · " + a.letter + (a.text ? " · " + a.text : "");
	const participants = Object.keys(w.scores);
	const spectator = !participants.includes(me);
	const playing = w.phase === "play";
	const voting = w.phase === "vote";
	const intro = w.phase === "intro";
	const mine = online && playing && w.active === me;
	const last = w.answers.at(-1);
	if (turn !== w.turn) {
		turn = w.turn;

		input.value = "";
	}
	get("round").textContent =
		"第 " + w.round + " / " + w.rounds + " 局" + (spectator ? " · 觀戰中" : "");
	get("topic").textContent = w.topic;
	if (done) {
		const ranking = participants.sort((a, b) => w.scores[b] - w.scores[a]);
		const winners = ranking.filter((id) => w.scores[id] === w.scores[ranking[0]]);
		get("winners").textContent = winners.map(name).join("、");
		get("scores").replaceChildren(
			...ranking.map((id) => {
				const badge = document.createElement("span");
				badge.classList.toggle("winner", winners.includes(id));
				const total = document.createElement("strong");
				total.textContent = w.scores[id] + " 分";
				badge.append(
					makeAvatar(room.players.find((p) => p.id === id)?.avatar),
					name(id) + (id === me ? "（你）" : ""),
					total,
				);
				return badge;
			}),
		);
		if (previousTurn !== w.turn) {
			window.scrollTo(0, 0);
		}
		previousTurn = w.turn;
		previousHolder = "";
		return;
	}
	get("turn").textContent = voting
		? "答題暫停 · 質疑投票"
		: w.phase === "review"
			? "最後答案確認中"
			: "";
	get("turn").hidden = playing;
	get("feedback").textContent = w.failed ? "" : w.message;
	get("feedback").hidden = !get("feedback").textContent;
	get("decision").hidden = !voting;
	if (voting && last) {
		get("voted").textContent =
			Object.keys(w.votes).length + " / " + (participants.length - 1) + " 票 · 有效達半數即通過";
		const cancel = get<HTMLButtonElement>("cancelChallenge");
		cancel.hidden = !host;
		cancel.disabled = !online;
		cancel.onclick = () => send({ type: "cancelChallenge", turn: w.turn });
		for (const key of ["valid", "invalid"]) {
			const button = get<HTMLButtonElement>(key);
			button.disabled = !online || spectator || last.id === me || Object.hasOwn(w.votes, me);
			button.setAttribute("aria-pressed", String(w.votes[me] === (key === "invalid")));
			button.onclick = () => send({ type: "vote", turn: w.turn, invalid: key === "invalid" });
		}
	}
	get("previous").hidden = !last || w.phase === "break";

	get("initial").textContent = last?.letter ?? "";
	get("last").textContent = last?.text ?? "";
	const challenge = get<HTMLButtonElement>("challenge");
	challenge.hidden =
		!last ||
		last.reviewed ||
		last.id === me ||
		!participants.includes(last.id) ||
		spectator ||
		(!playing && w.phase !== "review");
	challenge.disabled = !online;
	challenge.onclick = () => send({ type: "challenge", turn: w.turn });
	input.hidden = !mine && !(intro && w.active === me);
	input.disabled = intro;
	const next = get<HTMLButtonElement>("nextRound");
	const waiting = w.phase === "break" && !w.deadline;
	if (waiting && host) {
		const relay = get("relay");
		if (participants.length > 5) {
			relay.before(next);
		} else {
			relay.after(next);
		}
	}
	next.textContent = w.round === w.rounds ? "查看結果" : "下一題";
	next.hidden = !waiting || !host;
	next.disabled = !online;
	next.onclick = () => send({ type: "next", turn: w.turn });
	if (waiting && !host) {
		get("turn").textContent = w.round === w.rounds ? "等待房主公布結果" : "等待房主進入下一題";
	}
	const letters = get("letters");
	letters.hidden = !playing && !intro;

	const groups = rows[w.language].map((group) => {
		const row = document.createElement("div");
		for (const letter of group) {
			const b = document.createElement("button");
			b.textContent = letter;
			const used = w.answers.some((a) => a.letter === letter);
			b.disabled = !mine || used;
			b.classList.toggle("used", used);
			b.onclick = () => {
				for (const key of letters.querySelectorAll("button")) {
					key.disabled = true;
				}
				send({ type: "answer", letter, text: input.value, turn: w.turn });
			};
			row.append(b);
		}
		return row;
	});
	letters.replaceChildren(...groups);
	const gained = !!w.failed && previousTurn !== w.turn && previousHolder !== "";
	if (intro && previousTurn !== w.turn) {
		window.scrollTo(0, 0);
	}
	previousTurn = w.turn;
	renderRelay(w, room, me, gained);
	if (intro) {
		showIntro(w, room.now ?? Date.now());
	}
	get("history").hidden = !last || w.phase === "break";
	get("records").replaceChildren(
		...w.answers.map((a) => {
			const line = document.createElement("div");
			line.textContent = describe(a);
			return line;
		}),
	);
}

let previousTurn = "";

let previousHolder = "";
let previousRound = 0;
let previousPosition = 0;
function renderRelay(w: Wheel, room: Snapshot, me: string, gained: boolean) {
	const stage = get("relay");
	const parcel = get("parcel");
	const playing = w.phase === "play";
	const voting = w.phase === "vote";
	const exploded = !!w.failed;
	const holder = w.failed ?? w.active;
	const recap = w.phase === "break";
	const seats = Object.keys(w.scores);
	if (recap && seats.length > 5 && w.failed && seats.includes(w.failed)) {
		seats.push(...seats.splice(0, seats.indexOf(w.failed)));
	}
	const index = seats.indexOf(holder);
	// Keep the handoff visible even in rooms too large for one phone screen.
	const visible =
		recap || seats.length <= 5
			? seats
			: Array.from(
					{ length: 3 },
					(_, i) => seats[(Math.max(index, 0) + i + seats.length - 1) % seats.length],
				);
	const runners = get("runners");
	stage.classList.toggle("recap", recap);
	runners.classList.toggle("windowed", seats.length > 5 && !recap);
	if (parcel.parentElement !== stage) {
		stage.append(parcel);
	}
	runners.replaceChildren(
		...visible.map((id) => {
			const avatar = document.createElement("div");
			const face = makeAvatar(room.players.find((p) => p.id === id)?.avatar);
			avatar.classList.toggle("holding", holder === id);
			const caption = document.createElement("span");
			caption.textContent =
				(room.players.find((p) => p.id === id)?.name ?? "") + (id === me ? "（你）" : "");
			const score = document.createElement("strong");
			score.textContent = w.scores[id] + " 分";
			avatar.append(face, caption);
			if (exploded) {
				avatar.append(score);
			}
			if (recap) {
				const record = document.createElement("section");
				record.className = "answers";
				for (const answer of w.answers.filter((a) => a.id === id)) {
					const word = document.createElement("div");
					word.textContent = answer.letter + (answer.text ? " " + answer.text : "");
					record.append(word);
				}
				if (!record.childElementCount) {
					record.textContent = "未作答";
				}
				avatar.append(record);
				if (w.failed === id) {
					avatar.append(parcel);
				}
			}
			if (gained && id !== w.failed) {
				const point = document.createElement("i");
				point.className = "point";
				point.textContent = "+1";
				avatar.append(point);
				score.classList.add("earned");
			}
			return avatar;
		}),
	);
	const position = (id: string) => (100 * (visible.indexOf(id) + 0.5)) / visible.length;
	const speaker = w.answers.at(-1)?.id;
	const bubble = get("previous");
	const anchor = speaker && visible.includes(speaker) ? position(speaker) : 50;
	bubble.classList.toggle("flipped", anchor > 50);
	bubble.style.setProperty("--tail", anchor + "%");

	bubble.classList.toggle("detached", !speaker || !visible.includes(speaker));
	const target = index < 0 ? 50 : position(holder);
	const old = visible.includes(previousHolder) ? position(previousHolder) : previousPosition;
	const passing =
		playing && previousHolder && previousHolder !== holder && previousRound === w.round;
	const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const fuse = get("fuse");
	stage.hidden = false;
	parcel.hidden = !playing && !voting && (!exploded || index < 0);
	stage.classList.toggle("exploded", exploded);
	parcel.style.left = (recap ? 50 : target) + "%";
	if (passing && !reduced) {
		fuse.animate([{ width: "2px" }, { width: "2px" }], { duration: 480 });
		const dx = ((old - target) * stage.clientWidth) / 100;
		parcel.animate(
			[
				{ transform: "translate(" + dx + "px,0) rotate(-35deg)" },
				{ transform: "translate(" + dx / 2 + "px,-16px) rotate(12deg)" },
				{ transform: "translate(0,0) rotate(0)" },
			],
			{ duration: 480, easing: "ease-in-out" },
		);
	}
	previousPosition = target;
	previousHolder = holder;
	previousRound = w.round;
	fuse.classList.toggle("reverse", target > 50);
	const length = Math.max(target, 100 - target) - 8;
	const end = performance.now() + w.deadline - (room.now ?? Date.now());
	function burn() {
		const remaining = Math.max(0, end - performance.now());
		const ratio = Math.min(1, (voting ? w.paused : remaining) / (1000 * w.seconds));
		fuse.style.width = length * ratio + "cqw";
		stage.classList.toggle("urgent", playing && remaining < 3000);
		if (!playing && w.deadline) {
			get("phaseClock").textContent =
				(w.phase === "review" ? "確認剩餘 " : "下一題 ") + Math.ceil(remaining / 1000) + " 秒";
		}
	}
	get("phaseClock").textContent = "";
	if (w.phase === "intro") {
		stage.classList.remove("urgent");
		return;
	}
	burn();
	if (w.deadline) {
		timer = window.setInterval(burn, 60);
	}
}

let introFrame = 0;
function clearIntro() {
	cancelAnimationFrame(introFrame);
	get("intro").hidden = true;
	get("topic").style.visibility = "";
}
function showIntro(w: Wheel, now: number) {
	clearIntro();
	const end = performance.now() + w.deadline - now;
	const overlay = get("intro");
	const count = get("countdown");
	const reveal = get("reveal");
	const topic = get("topic");
	const shade = get("shade");
	const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
	overlay.hidden = false;
	topic.style.visibility = "hidden";
	reveal.textContent = w.topic;
	count.textContent = "";
	function frame() {
		const remaining = end - performance.now();
		const before = remaining - revealMs;
		count.hidden = before <= 0;
		reveal.hidden = before > 0;
		if (before > 0) {
			shade.style.opacity = "1";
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
		} else {
			const box = topic.getBoundingClientRect();
			const progress = Math.min(1, Math.max(0, remaining / 650));
			const center = progress * progress * (3 - 2 * progress);
			const size = Number.parseFloat(getComputedStyle(topic).fontSize);
			const zoom = reduced ? 1 : center;
			const width = box.width + (Math.min(innerWidth * 0.91, 780) - box.width) * zoom;
			const y = box.top + box.height / 2;
			reveal.style.top = y + (innerHeight / 2 - y) * zoom + "px";
			reveal.style.width = width + "px";
			reveal.style.fontSize = size + (Math.min(innerWidth * 0.135, 78) - size) * zoom + "px";
			shade.style.opacity = String(center);
		}
		if (remaining > 0) {
			introFrame = requestAnimationFrame(frame);
		}
	}
	frame();
}
