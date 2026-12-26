import { it, expect } from "vite-plus/test";
import { alphabets, filters, countdownMs, revealMs } from "../src/protocol";
import type { Settings, Wheel } from "../src/protocol";
import {
	isWheelCommand,
	advance,
	start,
	play,
	tick,
	pool,
	removeSeat,
	syncWheelSeats,
} from "../src/games/wheel";

const settings: Settings = { language: "zh", filters, seconds: 10, rounds: 2 };
function playingMatch(ids: Array<string>) {
	const match = start(settings, ids, -countdownMs - revealMs - 1);
	tick(match, 0);
	return match;
}
it("locks input through the intro and gives a full turn after reveal", () => {
	const match = start(settings, ["a", "b"], 100);
	const w = match.board;
	const ready = 100 + countdownMs + revealMs;
	expect(w.phase).toBe("intro");
	expect(answer(w, "ㄅ", ready - 1)).toBeTruthy();
	expect(tick(match, ready - 1)).toBe(false);
	expect(tick(match, ready)).toBe(true);
	expect(w.deadline).toBe(ready + 10_000);
});
function answer(w: Wheel, letter: string, now: number, id = w.active) {
	return play(w, { type: "answer", letter, text: "", turn: w.turn }, id, now);
}
it("filters by language and draws unique creative topics", () => {
	expect(pool(settings)).not.toContain("ㄅ開頭的品牌");
	const english = {
		...settings,
		language: "en",
		filters: filters.filter((key) => key.startsWith("創意")),
		rounds: 10,
	} satisfies Settings;
	const match = start(english, ["a", "b"], 0);
	expect(new Set(match.deck).size).toBe(10);
	expect(match.deck.every(Boolean)).toBe(true);
	expect(pool(english)).not.toContain("brands starting with A");
});
it("checks turn, letter reuse, score and next starter", () => {
	const match = playingMatch(["a", "b"]);
	const w = match.board;
	const first = w.active;
	expect(answer(w, "ㄅ", 10, "other")).toBeTruthy();
	expect(answer(w, "A", 10)).toBeTruthy();
	expect(answer(w, "ㄅ", 100)).toBeUndefined();
	expect(answer(w, "ㄅ", 200)).toBeTruthy();
	const failed = w.active;
	expect(answer(w, "ㄆ", 10_100)).toBeTruthy();
	tick(match, 10_100);
	expect(w.scores).toEqual({ [first]: 1, [failed]: 0 });
	const turn = w.turn;
	expect(tick(match, 90_000)).toBe(false);
	expect(advance(match, turn, false, 91_000)).toBe(false);
	expect(w.phase).toBe("break");
	expect(advance(match, turn, true, 92_000)).toBe(true);
	expect(advance(match, turn, true, 93_000)).toBe(false);
	expect(w.phase).toBe("intro");
	expect(w.deadline).toBe(92_000 + revealMs);
	tick(match, w.deadline);
	expect(w).toMatchObject({ phase: "play", active: failed, round: 2, answers: [] });
	tick(match, 102_000 + revealMs);
	expect(w.phase).toBe("break");
	expect(tick(match, 200_000)).toBe(false);
	expect(advance(match, w.turn, false, 201_000)).toBe(false);
	expect(advance(match, w.turn, true, 202_000)).toBe(true);
	expect(w.phase).toBe("finished");
	expect(advance(match, w.turn, true, 203_000)).toBe(false);
	expect(w.scores[first]).toBe(2);
});
function vote(w: Wheel, id: string, invalid: boolean, now: number) {
	return play(w, { type: "vote", turn: w.turn, invalid }, id, now);
}
const accepts = (seconds: number, rounds = 10) => {
	const cmd = { ...settings, type: "start", seconds, rounds };
	return isWheelCommand(cmd);
};
it("accepts only slider values", () => {
	for (const seconds of [5, 10, 15, 20, 25, 30]) {
		expect(accepts(seconds)).toBe(true);
	}
	for (const seconds of [0, 6, 35]) {
		expect(accepts(seconds)).toBe(false);
	}
	expect(accepts(5, 11)).toBe(false);
});
function challenged(count: number) {
	const match = playingMatch(["a", "b", "c", "d", "e"].slice(0, count));
	const w = match.board;
	const first = w.active;
	answer(w, "ㄅ", 1000);
	const second = w.active;
	play(w, { type: "challenge", turn: w.turn }, second, 3000);
	return { match, w, first, second, voters: Object.keys(w.scores).filter((id) => id !== first) };
}
it("excludes speaker and spectators, accepts half immediately", () => {
	const { match, w, first, second, voters } = challenged(5);
	expect(vote(w, first, true, 3100)).toBeTruthy();
	expect(vote(w, "outsider", false, 3200)).toBeTruthy();
	vote(w, voters[0], false, 4000);
	expect(vote(w, voters[0], true, 4200)).toBeTruthy();
	expect(tick(match, 90_000)).toBe(false);
	expect(w.phase).toBe("vote");
	vote(w, voters[1], false, 91_000);
	expect(w).toMatchObject({ phase: "play", active: second, deadline: 99_000, message: "" });
	expect(w.answers[0].reviewed).toBe(true);
});
it("requires a strict invalid majority and restores remaining time", () => {
	const { w, first, voters } = challenged(5);
	vote(w, voters[0], true, 4000);
	vote(w, voters[1], true, 5000);
	expect(w.phase).toBe("vote");
	vote(w, voters[2], true, 6000);
	expect(w).toMatchObject({ active: first, deadline: 15_000, answers: [], phase: "play" });
});
it("recomputes the threshold on departure", () => {
	const { w, voters } = challenged(4);
	vote(w, voters[0], false, 4000);
	expect(w.phase).toBe("vote");
	removeSeat(w, voters[2], 5000);
	expect(w.phase).toBe("play");
});
it("only the host can cancel, treating the answer as valid", () => {
	const { w, second, voters } = challenged(3);
	vote(w, voters[0], true, 4000);
	const cancel = { type: "cancelChallenge", turn: w.turn } as const;
	expect(play(w, cancel, "b", 5500)).toBeTruthy();
	expect(w.phase).toBe("vote");
	play(w, cancel, "a", 6000, true);
	expect(w).toMatchObject({ phase: "play", active: second, deadline: 14_000, message: "" });
	expect(w.answers[0].reviewed).toBe(true);
});
it("allows a final challenge before scoring a full wheel", () => {
	const match = playingMatch(["a", "b"]);
	const w = match.board;
	for (const letter of alphabets.zh) {
		answer(w, letter, 100);
	}
	expect(w.phase).toBe("review");
	play(w, { type: "challenge", turn: w.turn }, w.active, 200);
	vote(w, "a", true, 210);
	vote(w, "b", true, 220);
	expect(w.answers).toHaveLength(23);
	answer(w, "ㄩ", 300);
	tick(match, 4300);
	expect(w.scores).toEqual({ a: 1, b: 1 });
});

it("combines only the checked topic categories", () => {
	const group = (...keys: Array<string>) => pool({ ...settings, filters: keys });
	const a = group("一般主題廣泛");
	const b = group("一般主題特定");
	expect(a.length).toBeGreaterThan(0);
	expect(b.length).toBeGreaterThan(0);
	expect(new Set(group("一般主題廣泛", "一般主題特定"))).toEqual(new Set([...a, ...b]));
	const cmd = { ...settings, type: "start", filters: [] };
	expect(isWheelCommand(cmd)).toBe(false);
});

it("shows selected translations together and only includes translated English topics", () => {
	const multi = { ...settings, language: "zh-cn-en" as const };
	expect(isWheelCommand({ ...multi, type: "start" })).toBe(true);
	expect(pool(multi)).toContain("動物\n动物\nanimals");
	expect(pool(multi).every((t) => t.split("\n").length === 3)).toBe(true);
	expect(pool({ ...settings, language: "cn" })).toContain("动物");
	const invalid = { ...settings, type: "start", language: "" };
	expect(isWheelCommand(invalid)).toBe(false);
});

it("passes over offline players and gives the next available player a full timer", () => {
	const w = playingMatch(["a", "b", "c"]).board;
	w.active = "b";
	const stale = w.turn;
	syncWheelSeats(w, new Set(["a", "c"]), 100);
	expect(w.active).toBe("c");
	expect(w.deadline).toBe(10_100);
	expect(w.turn).not.toBe(stale);
	syncWheelSeats(w, new Set(), 500);
	expect(w.deadline).toBe(0);
	syncWheelSeats(w, new Set(["b"]), 3000);
	expect(w.active).toBe("b");
	expect(w.deadline).toBe(13_000);
});
