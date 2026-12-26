import { expect, it } from "vite-plus/test";
import {
	tieAnomia,
	anomiaSnapshot,
	drawAnomia,
	isAnomiaCommand,
	pool,
	removeAnomiaSeat,
	resolveAnomia,
	syncAnomiaSeats,
	startAnomia,
} from "../src/games/anomia";
import type { AnomiaCard, AnomiaSettings, Command } from "../src/protocol";

const card = (symbol: number): AnomiaCard => ({
	topic: "topic",
	symbols: [symbol],
	wild: false,
});
const settings = (overrides: Partial<AnomiaSettings> = {}): AnomiaSettings => ({
	mode: "online",
	playerOrder: ["a", "b"],
	language: "zh",
	filters: ["一般主題廣泛", "一般主題中等"],
	questions: 25,
	wildcards: false,
	...overrides,
});

it("detects matching tops and awards the losing top card to the winner", () => {
	const match = startAnomia(settings(), ["a", "b"]);
	match.board.active = "a";
	match.deck = [card(4), card(4)];
	match.board.drawCount = 2;

	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.phase).toBe("play");
	expect(drawAnomia(match, match.board.turn, "b")).toBeUndefined();
	expect(match.board.phase).toBe("duel");
	expect(match.board.duel).toEqual(["a", "b"]);

	expect(resolveAnomia(match, match.board.turn, "a", "b")).toBeUndefined();
	expect(match.board.phase).toBe("finished");
	expect(match.board.won).toEqual({ a: 1, b: 0 });
	expect(match.board.piles.b).toEqual([]);
});

it("waits for the same player to draw again and applies the current symbol pair", () => {
	const match = startAnomia(settings(), ["a", "b"]);
	match.board.active = "a";
	match.deck = [card(2), card(1), { symbols: [1, 2], wild: true }];
	match.board.drawCount = 3;

	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.drawCount).toBe(2);
	expect(match.board.active).toBe("a");
	expect(anomiaSnapshot(match).players[0].top).toBeNull();
	expect(anomiaSnapshot(match).pendingWild).toEqual({ wild: true, symbols: [1, 2] });
	expect(drawAnomia(match, match.board.turn, "b")).toBeTruthy();
	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.piles.a.at(-1)).toEqual(card(1));
	expect(drawAnomia(match, match.board.turn, "b")).toBeUndefined();
	expect(match.board.duel).toEqual(["a", "b"]);
	expect(match.board.wildPair).toEqual([1, 2]);
	expect(match.board.drawCount).toBe(0);
	expect(resolveAnomia(match, match.board.turn, "a", "a")).toBeUndefined();
	expect(match.board.phase).toBe("finished");
	expect(match.board.won.a).toBe(1);
	const snapshot = anomiaSnapshot(match);
	expect(snapshot.players.map((player) => player.top)).toEqual([card(1), null]);
	expect(snapshot.wildPair).toEqual([1, 2]);
	expect(snapshot).not.toHaveProperty("deck");
	expect(snapshot).not.toHaveProperty("piles");
});

it("replaces the previous wild pair when another wild is drawn", () => {
	const match = startAnomia(settings(), ["a", "b"]);
	match.board.active = "a";
	match.board.wildPair = [1, 2];
	match.board.piles.b.push(card(1));
	match.deck = [card(2), { symbols: [3, 4], wild: true }];
	match.board.drawCount = 2;

	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.wildPair).toEqual([3, 4]);
	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.phase).toBe("finished");
	expect(match.board.duel).toBeUndefined();
	expect(match.board.piles.a.at(-1)).toEqual(card(2));
});

it("chooses symbol counts from player count and adds wildcards outside the topic count", () => {
	const standard = startAnomia(settings(), ["a", "b", "c"]);
	const wildThree = startAnomia(settings({ wildcards: true }), ["a", "b", "c"]);
	const wildTwelve = startAnomia(
		settings({ wildcards: true }),
		Array.from({ length: 12 }, (_, index) => String(index)),
	);

	expect(standard.board.symbolCount).toBe(5);
	expect(standard.board.drawCount).toBe(25);
	expect(wildThree.board.symbolCount).toBe(6);
	expect(wildThree.board.drawCount).toBe(28);
	expect(wildTwelve.board.symbolCount).toBe(12);
	expect(wildTwelve.board.questions).toBe(25);
	expect(wildTwelve.board.filters).toEqual(settings().filters);
	expect(new Set(wildTwelve.deck.filter((card) => !card.wild).map((card) => card.topic)).size).toBe(
		25,
	);
	expect(wildTwelve.deck.filter((card) => card.wild)).toHaveLength(3);
});

it("keeps the configured seat order for tabletop turns", () => {
	const order = ["c", "a", "b"];
	const match = startAnomia(settings({ mode: "table", playerOrder: order }), order);

	expect(match.board.mode).toBe("table");
	expect(match.board.playerOrder).toEqual(order);
	expect(match.board.players).toEqual(order);
	expect(order).toContain(match.board.active);
});

it("validates the supported question counts and topic filters", () => {
	const command = {
		type: "anomiaStart",
		...settings(),
	} satisfies Command;
	expect(isAnomiaCommand(command)).toBe(true);
	const invalidQuestion = { ...command, questions: 30 };
	const invalidFilter = { ...command, filters: ["not-a-filter"] };
	const creativeFilter = { ...command, filters: ["創意主題廣泛"] };
	const invalidOrder = { ...command, playerOrder: ["a", "a"] };
	expect(isAnomiaCommand(invalidQuestion)).toBe(false);
	expect(isAnomiaCommand(invalidFilter)).toBe(false);
	expect(isAnomiaCommand(creativeFilter)).toBe(false);
	expect(isAnomiaCommand(invalidOrder)).toBe(false);
	expect(pool(settings()).length).toBeGreaterThanOrEqual(25);
});

it("defers duels on existing topics through consecutive wilds until a topic is drawn", () => {
	const match = startAnomia(settings({ wildcards: true }), ["a", "b"]);
	match.board.active = "a";
	match.board.piles.a.push(card(1));
	match.board.piles.b.push(card(2));
	const wild = { symbols: [1, 2], wild: true };
	match.deck = [card(5), wild, { symbols: [3, 4], wild: true }];
	match.board.drawCount = 3;
	const turn = match.board.turn;
	expect(drawAnomia(match, turn, "a")).toBeUndefined();
	expect(drawAnomia(match, turn, "a")).toBeTruthy();
	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.phase).toBe("play");
	expect(match.board.duel).toBeUndefined();
	expect(match.board.active).toBe("a");
	expect(anomiaSnapshot(match).players[0].top).toEqual(card(1));
	expect(anomiaSnapshot(match).pendingWild).toEqual(wild);
	expect(resolveAnomia(match, match.board.turn, "b", "b")).toBeTruthy();
	expect(drawAnomia(match, match.board.turn, "b")).toBeTruthy();
	expect(drawAnomia(match, match.board.turn, "a")).toBeUndefined();
	expect(match.board.phase).toBe("finished");
	expect(match.board.piles.a).toEqual([card(1), card(5)]);
	expect(match.board.won.b).toBe(0);
});

it("does not interrupt a wild draw for two other players, even on reconnect", () => {
	const match = startAnomia(settings({ wildcards: true }), ["a", "b", "c"]);
	const board = match.board;
	board.active = "c";
	board.piles.a.push(card(1));
	board.piles.b.push(card(2));
	match.deck = [card(5), { symbols: [1, 2], wild: true }];
	expect(drawAnomia(match, board.turn, "c")).toBeUndefined();
	syncAnomiaSeats(match, new Set(["a", "c"]));
	syncAnomiaSeats(match, new Set(["a", "b", "c"]));
	expect(board.phase).toBe("play");
	expect(board.active).toBe("c");
	expect(board.duel).toBeUndefined();
	expect(drawAnomia(match, board.turn, "c")).toBeUndefined();
	expect(board.pendingWild).toBeUndefined();
	expect(board.duel).toEqual(["a", "b"]);
});

it("scales wilds with topic count and ends on a topic", () => {
	const match = startAnomia(settings({ wildcards: true, questions: 100 }), ["a", "b"]);
	expect(match.deck.filter((card) => card.wild)).toHaveLength(10);
	expect(match.deck[0].wild).toBe(false);
});

it("keeps all three translations on one card", () => {
	const multi = settings({ language: "zh-cn-en" });
	expect(pool(multi)).toContain("動物\n动物\nanimals");
	expect(startAnomia(multi, ["a", "b"]).deck.every((c) => c.topic?.split("\n").length === 3)).toBe(
		true,
	);
});

it("draws 200 unique topics per game and never puts a wild in the player's pile", () => {
	for (const language of ["zh", "cn", "en", "zh-cn", "zh-en", "cn-en", "zh-cn-en"] as const) {
		const match = startAnomia(
			settings({
				language,
				questions: 200,
				wildcards: true,
				filters: ["一般主題廣泛", "一般主題中等", "一般主題特定"],
			}),
			["a", "b", "c"],
		);
		const seen = new Set<string>();
		const board = match.board;
		while (match.deck.length) {
			if (board.duel) {
				const [winner] = board.duel;
				expect(resolveAnomia(match, board.turn, winner, winner)).toBeUndefined();
				continue;
			}
			const next = match.deck.at(-1);
			const id = board.active;
			const previous = board.piles[id].at(-1) ?? null;
			expect(drawAnomia(match, board.turn, id)).toBeUndefined();
			if (next?.wild) {
				expect(anomiaSnapshot(match).players.find((p) => p.id === id)?.top).toEqual(previous);
				expect(board.piles[id].some((c) => c.wild)).toBe(false);
			} else if (next?.topic) {
				expect(seen.has(next.topic)).toBe(false);
				seen.add(next.topic);
			}
		}
		expect(seen.size).toBe(200);
	}
});

it("skips absent seats without losing their piles and resumes their original order", () => {
	const match = startAnomia(settings(), ["a", "b", "c"]);
	const b = match.board;
	b.active = "b";
	b.piles.b.push(card(3));
	match.deck = [card(2), card(1), { wild: true, symbols: [4, 5] }];
	drawAnomia(match, b.turn, "b");
	const stale = b.turn;
	syncAnomiaSeats(match, new Set(["a", "c"]));
	expect(b.active).toBe("c");
	expect(b.turn).not.toBe(stale);
	expect(b.pendingWild).toBeUndefined();
	expect(b.piles.b).toEqual([card(3)]);
	syncAnomiaSeats(match, new Set(["a", "b", "c"]));
	drawAnomia(match, b.turn, "c");
	drawAnomia(match, b.turn, "a");
	expect(b.active).toBe("b");
});

function tiedGame(ids: Array<string>) {
	const match = startAnomia(settings(), ids);
	match.board.active = "a";
	match.deck = [card(3), card(3)];
	for (const id of ["a", "b"]) {
		drawAnomia(match, match.board.turn, id);
	}
	return match;
}

it("lets either player reveal a shared bonus topic in the final two-player duel and awards only the original card", () => {
	const match = tiedGame(["a", "b"]);
	const b = match.board;
	const original = b.turn;
	expect(tieAnomia(match, original, "a", "anomiaTie")).toBeUndefined();
	expect(tieAnomia(match, original, "b", "anomiaTie")).toBeTruthy();
	const waiting = b.turn;
	expect(b.tiebreak?.topic).toBeUndefined();
	expect(resolveAnomia(match, waiting, "a", "a")).toBeTruthy();
	expect(tieAnomia(match, waiting, "outside", "anomiaTieDraw")).toBeTruthy();
	expect(tieAnomia(match, waiting, "a", "anomiaTieDraw")).toBeUndefined();
	const topic = anomiaSnapshot(match, "a").tiebreak?.topic;
	tieAnomia(match, waiting, "b", "anomiaTieDraw");
	expect(anomiaSnapshot(match, "b").tiebreak?.topic).toBe(topic);
	expect(topic).toBeTruthy();
	expect(tieAnomia(match, b.turn, "b", "anomiaTie")).toBeUndefined();
	expect(tieAnomia(match, b.turn, "b", "anomiaTieDraw")).toBeUndefined();
	expect(b.tiebreak?.topic).toBeTruthy();
	expect(b.tiebreak?.topic).not.toEqual(topic);
	expect(b.piles).toEqual({ a: [card(3)], b: [card(3)] });
	expect(resolveAnomia(match, b.turn, "b", "b")).toBeUndefined();
	expect(b.won).toEqual({ a: 0, b: 1 });
	expect(b.phase).toBe("finished");
	expect(b.tiebreak).toBeUndefined();
});

it("only accepts one reveal from a third player and preserves the deck and next turn", () => {
	const match = tiedGame(["a", "b", "c", "d"]);
	const b = match.board;
	match.deck = [card(2)];
	b.drawCount = 1;
	expect(tieAnomia(match, b.turn, "c", "anomiaTie")).toBeTruthy();
	tieAnomia(match, b.turn, "b", "anomiaTie");
	const waiting = b.turn;
	expect(resolveAnomia(match, waiting, "b", "b")).toBeTruthy();
	for (const id of ["a", "b", "d", "outside"]) {
		expect(tieAnomia(match, waiting, id, "anomiaTieDraw")).toBeTruthy();
	}
	expect(tieAnomia(match, waiting, "c", "anomiaTieDraw")).toBeUndefined();
	expect(tieAnomia(match, waiting, "d", "anomiaTieDraw")).toBeTruthy();
	expect(b.tiebreak?.topic).toBeTruthy();
	expect(anomiaSnapshot(match, "a").tiebreak?.topic).toBeUndefined();
	expect(anomiaSnapshot(match, "c").tiebreak?.topic).toEqual(b.tiebreak?.topic);
	expect(resolveAnomia(match, b.turn, "a", "a")).toBeUndefined();
	expect(b.active).toBe("c");
	expect(match.deck).toEqual([card(2)]);
	expect(b.drawCount).toBe(1);
	expect(b.phase).toBe("play");
});

it("lets either duelist reveal if the last third player goes away while waiting", () => {
	const match = tiedGame(["a", "b", "c"]);
	const b = match.board;
	tieAnomia(match, b.turn, "a", "anomiaTie");
	expect(b.tiebreak?.drawer).toBe("c");
	const oldTurn = b.turn;
	syncAnomiaSeats(match, new Set(["a", "b"]));
	expect(b.tiebreak).toEqual({ drawer: undefined });
	expect(tieAnomia(match, oldTurn, "c", "anomiaTieDraw")).toBeTruthy();
	expect(tieAnomia(match, b.turn, "b", "anomiaTieDraw")).toBeUndefined();
	expect(anomiaSnapshot(match, "a").tiebreak?.topic).toBeTruthy();
	expect(anomiaSnapshot(match, "c").tiebreak?.topic).toBeUndefined();
});

it("waits for a shared reveal when several players leave before or during a tie", () => {
	for (const leave of [false, true]) {
		const match = tiedGame(["a", "b", "c", "d"]);
		const b = match.board;
		if (leave) {
			tieAnomia(match, b.turn, "a", "anomiaTie");
			removeAnomiaSeat(match, "c");
			removeAnomiaSeat(match, "d");
		}
		syncAnomiaSeats(match, new Set(["a", "b"]));
		if (!leave) {
			tieAnomia(match, b.turn, "a", "anomiaTie");
		}
		expect(b.tiebreak).toEqual({ drawer: undefined });
		expect(tieAnomia(match, b.turn, "a", "anomiaTieDraw")).toBeUndefined();
		const topic = anomiaSnapshot(match, "a").tiebreak?.topic;
		expect(topic).toBeTruthy();
		expect(anomiaSnapshot(match, "b").tiebreak?.topic).toBe(topic);
	}
});

it("reassigns the bonus card to an online player without drawing twice", () => {
	const match = tiedGame(["a", "b", "c", "d"]);
	const b = match.board;
	tieAnomia(match, b.turn, "a", "anomiaTie");
	expect(b.tiebreak?.drawer).toBe("c");
	syncAnomiaSeats(match, new Set(["a", "b", "d"]));
	expect(b.tiebreak?.drawer).toBe("d");
	tieAnomia(match, b.turn, "d", "anomiaTieDraw");
	const topic = b.tiebreak?.topic;
	expect(topic).toBeTruthy();
	syncAnomiaSeats(match, new Set(["a", "b", "c"]));
	expect(anomiaSnapshot(match, "c").tiebreak?.topic).toBe(topic);
	expect(anomiaSnapshot(match, "a").tiebreak).toEqual({ drawer: "c", revealed: true });
});
