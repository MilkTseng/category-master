import { topicGameIds } from "./registry";
import { topicPool, countsFor } from "./topics";
import { isLanguage, keyboard } from "../protocol";
import { alphabets, filters, countdownMs, revealMs } from "../protocol";
import type { Wheel, WheelCommand, Settings } from "../protocol";

export type Match = { board: Wheel; deck: Array<string> };
export function isWheelCommand(c: object & { type: unknown }): c is WheelCommand {
	if (c.type === "start") {
		return (
			"language" in c &&
			isLanguage(c.language) &&
			"filters" in c &&
			Array.isArray(c.filters) &&
			c.filters.length > 0 &&
			c.filters.length <= filters.length &&
			c.filters.every((key: unknown) => typeof key === "string" && filters.includes(key)) &&
			"seconds" in c &&
			typeof c.seconds === "number" &&
			Number.isInteger(c.seconds) &&
			c.seconds >= 5 &&
			c.seconds <= 30 &&
			c.seconds % 5 === 0 &&
			"rounds" in c &&
			typeof c.rounds === "number" &&
			Number.isInteger(c.rounds) &&
			c.rounds >= 1 &&
			c.rounds <= 10
		);
	}
	if (!("turn" in c) || typeof c.turn !== "string") {
		return false;
	}
	if (c.type === "answer") {
		return (
			"letter" in c &&
			typeof c.letter === "string" &&
			c.letter.length === 1 &&
			"text" in c &&
			typeof c.text === "string" &&
			c.text.length <= 40
		);
	}
	if (c.type === "vote") {
		return "invalid" in c && typeof c.invalid === "boolean";
	}
	return c.type === "cancelChallenge" || c.type === "challenge" || c.type === "next";
}
export const pool = topicPool(topicGameIds["letter-wheel"]);
export const topicCounts = countsFor(pool);

export function start(s: Settings, ids: Array<string>, now: number): Match {
	const choices = pool(s);
	const deck: Array<string> = [];
	for (let i = 0; i < s.rounds; i++) {
		const index = Math.floor(Math.random() * choices.length);
		deck.push(choices.splice(index, 1)[0]);
	}
	const { language, filters: selected, seconds, rounds } = s;
	return {
		deck,
		board: {
			language,
			filters: selected,
			seconds,
			rounds,
			round: 1,
			topic: deck[0],
			phase: "intro",
			active: ids[Math.floor(Math.random() * ids.length)],
			turn: crypto.randomUUID(),
			deadline: now + countdownMs + revealMs,
			scores: Object.fromEntries(ids.map((id) => [id, 0])),
			answers: [],
			votes: {},
			paused: 0,
			message: "",
		},
	};
}
function transition(w: Wheel, phase: Wheel["phase"], now: number, ms: number) {
	w.phase = phase;
	w.deadline = ms ? now + ms : 0;
	w.turn = crypto.randomUUID();
}
function finishRound(w: Wheel, now: number, failed?: string) {
	for (const id of Object.keys(w.scores)) {
		if (id !== failed) {
			w.scores[id]++;
		}
	}
	w.failed = failed;
	w.message = failed ? "" : "全部用完！每人得 1 分";
	transition(w, "break", now, failed || w.round === w.rounds ? 0 : 4000);
}
function full(w: Wheel) {
	return w.answers.length === alphabets[keyboard(w.language)].length;
}
function resolve(w: Wheel, now: number, cancelled = false) {
	const last = w.answers.at(-1);
	if (!last) {
		return;
	}
	const eligible = Object.keys(w.scores).length - 1;
	const votes = Object.values(w.votes);
	const invalidCount = votes.filter(Boolean).length;
	const validCount = votes.length - invalidCount;
	const invalid = !cancelled && invalidCount * 2 > eligible;
	if (!cancelled && !invalid && validCount * 2 < eligible) {
		return;
	}
	w.votes = {};
	if (invalid) {
		w.answers.pop();
		w.active = last.id;
		w.message = "質疑成立，請換一個答案";
		transition(w, "play", now, last.remaining);
	} else {
		last.reviewed = true;
		w.message = "";
		if (full(w)) {
			finishRound(w, now);
		} else {
			transition(w, "play", now, w.paused);
		}
	}
}
function newRound(match: Match, now: number) {
	const w = match.board;
	w.topic = match.deck[w.round++];
	w.answers = [];
	delete w.failed;
	w.message = "";
	transition(w, "intro", now, revealMs);
}
export function advance(match: Match, turn: string, isHost: boolean, now: number) {
	const w = match.board;
	if (!isHost || w.phase !== "break" || w.deadline || w.turn !== turn) {
		return false;
	}
	if (w.round === w.rounds) {
		transition(w, "finished", now, 0);
	} else {
		newRound(match, now);
	}
	return true;
}
export function tick(match: Match, now: number) {
	const w = match.board;
	if (!w.deadline || now < w.deadline) {
		return false;
	}
	switch (w.phase) {
		case "intro":
			transition(w, "play", now, w.seconds * 1000);
			break;
		case "finished":
			return false;
		case "vote":
			return false;
		case "review":
			finishRound(w, now);
			break;
		case "play":
			finishRound(w, now, w.active);
			break;
		case "break":
			newRound(match, now);
			break;
	}
	return true;
}
export function play(
	w: Wheel,
	c: Exclude<WheelCommand, { type: "start" | "next" }>,
	id: string,
	now: number,
	isHost = false,
) {
	if (c.turn !== w.turn) {
		return "回合已變更";
	}
	if (c.type === "cancelChallenge") {
		if (!isHost || w.phase !== "vote") {
			return "只有房主能取消質疑";
		}
		resolve(w, now, true);
		return;
	}
	if ((w.deadline !== 0 && now >= w.deadline) || !Object.hasOwn(w.scores, id)) {
		return "回合已變更";
	}
	const last = w.answers.at(-1);
	const ids = Object.keys(w.scores);
	if (c.type === "answer") {
		if (w.phase !== "play" || w.active !== id) {
			return "還沒輪到你";
		}
		if (
			!alphabets[keyboard(w.language)].includes(c.letter) ||
			w.answers.some((a) => a.letter === c.letter)
		) {
			return "請選擇可用的符號";
		}
		w.answers.push({
			id,
			letter: c.letter,
			text: c.text.trim(),
			remaining: w.deadline - now,
			reviewed: false,
		});
		w.active = ids[(ids.indexOf(id) + 1) % ids.length];
		w.message = "";
		if (full(w)) {
			transition(w, "review", now, 4000);
		} else {
			transition(w, "play", now, w.seconds * 1000);
		}
		return;
	}
	if (!last || last.id === id || last.reviewed || !Object.hasOwn(w.scores, last.id)) {
		return "無法質疑此答案";
	}
	if (c.type === "challenge") {
		if (w.phase !== "play" && w.phase !== "review") {
			return "目前無法質疑";
		}
		w.paused = w.deadline - now;
		transition(w, "vote", now, 0);
		w.votes = {};
	} else {
		if (w.phase !== "vote" || Object.hasOwn(w.votes, id)) {
			return "目前無法投票";
		}
		w.votes[id] = c.invalid;
		resolve(w, now);
	}
}
export function removeSeat(w: Wheel, id: string, now: number) {
	const ids = Object.keys(w.scores);
	if (!ids.includes(id)) {
		return;
	}
	delete w.scores[id];
	delete w.votes[id];
	if (ids.length <= 2 || w.phase === "finished") {
		return;
	}
	if (w.active === id) {
		w.active = ids[(ids.indexOf(id) + 1) % ids.length];
		if (w.phase === "play") {
			transition(w, "play", now, w.seconds * 1000);
		}
		if (w.phase === "vote") {
			w.paused = w.seconds * 1000;
		}
	}
	if (w.phase === "vote") {
		resolve(w, now, w.answers.at(-1)?.id === id);
	}
}

export function syncWheelSeats(w: Wheel, online: ReadonlySet<string>, now: number) {
	if (w.phase !== "play" && w.phase !== "intro") {
		return;
	}
	const ids = Object.keys(w.scores);
	const index = ids.indexOf(w.active);
	for (let step = 0; step < ids.length; step++) {
		const id = ids[(index + step) % ids.length];
		if (!online.has(id)) {
			continue;
		}
		if (w.active !== id || !w.deadline) {
			w.active = id;
			if (w.phase === "play") {
				transition(w, "play", now, w.seconds * 1000);
			}
		}
		return;
	}
	if (w.phase === "play" && w.deadline) {
		transition(w, "play", now, 0);
	}
}
