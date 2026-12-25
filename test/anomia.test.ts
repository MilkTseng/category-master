import { expect, it } from "vite-plus/test";
import {
	anomiaSnapshot,
	drawAnomia,
	isAnomiaCommand,
	pool,
	resolveAnomia,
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

it("allows a wild card to trigger a cascading duel and hides the draw deck", () => {
	const match = startAnomia(settings(), ["a", "b", "c"]);
	match.board.active = "a";
	match.deck = [{ symbols: [1, 2], wild: true }, card(2), card(1)];
	match.board.drawCount = 3;

	for (const player of ["a", "b", "c"]) {
		expect(drawAnomia(match, match.board.turn, player)).toBeUndefined();
	}
	expect(match.board.duel).toEqual(["a", "c"]);
	expect(resolveAnomia(match, match.board.turn, "c", "a")).toBeUndefined();
	expect(match.board.duel).toEqual(["b", "c"]);
	expect(match.board.chain).toBe(true);
	expect(resolveAnomia(match, match.board.turn, "c", "b")).toBeUndefined();
	expect(match.board.phase).toBe("finished");
	expect(match.board.won.c).toBe(2);
	const snapshot = anomiaSnapshot(match);
	expect(snapshot.players.map((player) => player.top)).toEqual([
		null,
		null,
		{ symbols: [1, 2], wild: true },
	]);
	expect(snapshot).not.toHaveProperty("deck");
	expect(snapshot).not.toHaveProperty("piles");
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
	expect(wildThree.board.drawCount).toBe(33);
	expect(wildTwelve.board.symbolCount).toBe(12);
	expect(wildTwelve.board.questions).toBe(25);
	expect(wildTwelve.board.filters).toEqual(settings().filters);
	expect(new Set(wildTwelve.deck.filter((card) => !card.wild).map((card) => card.topic)).size).toBe(
		25,
	);
	expect(wildTwelve.deck.filter((card) => card.wild)).toHaveLength(8);
});

it("keeps the configured seat order for tabletop turns", () => {
	const order = ["c", "a", "b"];
	const match = startAnomia(settings({ mode: "table", playerOrder: order }), order);

	expect(match.board.mode).toBe("table");
	expect(match.board.playerOrder).toEqual(order);
	expect(match.board.players).toEqual(order);
	expect(match.board.active).toBe("c");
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
