import { topicGameIds } from "./registry";
import topics from "../topics.json";
import { anomiaQuestionCounts, filters as availableFilters } from "../protocol";
import type { Anomia, AnomiaCard, AnomiaCommand, AnomiaSettings } from "../protocol";

const anomiaFilters = availableFilters.filter((filter) => filter.startsWith("一般主題"));

export type AnomiaMatch = {
	board: Omit<Anomia, "players"> & {
		players: Array<string>;
		piles: Record<string, Array<AnomiaCard>>;
		won: Record<string, number>;
	};
	deck: Array<AnomiaCard>;
};

function isLanguage(value: unknown): value is "zh" | "en" {
	return value === "zh" || value === "en";
}

export function isAnomiaCommand(c: object & { type: unknown }): c is AnomiaCommand {
	if (c.type === "anomiaStart") {
		return (
			"mode" in c &&
			(c.mode === "online" || c.mode === "table") &&
			"playerOrder" in c &&
			Array.isArray(c.playerOrder) &&
			c.playerOrder.length >= 2 &&
			c.playerOrder.every((id: unknown) => typeof id === "string" && id.length > 0) &&
			new Set(c.playerOrder).size === c.playerOrder.length &&
			"language" in c &&
			isLanguage(c.language) &&
			"filters" in c &&
			Array.isArray(c.filters) &&
			c.filters.length > 0 &&
			c.filters.length <= anomiaFilters.length &&
			c.filters.every(
				(filter: unknown) => typeof filter === "string" && anomiaFilters.includes(filter),
			) &&
			new Set(c.filters).size === c.filters.length &&
			"questions" in c &&
			typeof c.questions === "number" &&
			anomiaQuestionCounts.some((count) => count === c.questions) &&
			"wildcards" in c &&
			typeof c.wildcards === "boolean"
		);
	}
	if (c.type === "anomiaDraw") {
		return "turn" in c && typeof c.turn === "string";
	}
	return (
		c.type === "anomiaResult" &&
		"turn" in c &&
		typeof c.turn === "string" &&
		"winner" in c &&
		typeof c.winner === "string"
	);
}

function shuffle<T>(values: Array<T>) {
	for (let i = values.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[values[i], values[j]] = [values[j], values[i]];
	}
	return values;
}

export function pool(settings: Pick<AnomiaSettings, "language" | "filters">) {
	const choices = new Set(
		topics
			.filter(
				(topic) =>
					topic.games.includes(topicGameIds["word-turn"]) &&
					settings.filters.includes(
						topic.category + (topic.breadth?.replace(/^[123]\s*/, "") || "未分類"),
					) &&
					(settings.language === "zh" || topic.language === "中英皆可") &&
					topic[settings.language],
			)
			.map((topic) => topic[settings.language])
			.filter((topic): topic is string => typeof topic === "string" && topic.length > 0),
	);
	return [...choices];
}

function topicCounts(language: AnomiaSettings["language"]) {
	return Object.fromEntries(
		availableFilters.map((filter) => [filter, pool({ language, filters: [filter] }).length]),
	);
}

export const anomiaTopicCounts = {
	zh: topicCounts("zh"),
	en: topicCounts("en"),
};

function makeDeck(settings: AnomiaSettings, symbolCount: number) {
	const cards: Array<AnomiaCard> = shuffle(
		shuffle(pool(settings))
			.slice(0, settings.questions)
			.map((topic): AnomiaCard => ({
				topic,
				symbols: [Math.floor(Math.random() * symbolCount)],
				wild: false,
			})),
	);
	if (settings.wildcards) {
		for (let i = 0; i < 8; i++) {
			const first = Math.floor(Math.random() * symbolCount);
			let second = Math.floor(Math.random() * (symbolCount - 1));
			if (second >= first) {
				second++;
			}
			cards.push({ symbols: [first, second], wild: true });
		}
	}
	return shuffle(cards);
}

function overlaps(a: AnomiaCard, b: AnomiaCard) {
	return a.symbols.some((symbol) => b.symbols.includes(symbol));
}

function findDuel(match: AnomiaMatch): [string, string] | undefined {
	const { players, piles } = match.board;
	for (let i = 0; i < players.length; i++) {
		const first = piles[players[i]]?.at(-1);
		if (!first) {
			continue;
		}
		for (let j = i + 1; j < players.length; j++) {
			const second = piles[players[j]]?.at(-1);
			if (second && overlaps(first, second)) {
				return [players[i], players[j]];
			}
		}
	}
}

function detectDuel(match: AnomiaMatch, chain = false) {
	const duel = findDuel(match);
	if (duel) {
		match.board.duel = duel;
		match.board.chain = chain;
		match.board.phase = "duel";
	} else {
		delete match.board.duel;
		delete match.board.chain;
		match.board.phase = match.deck.length ? "play" : "finished";
	}
	match.board.turn = crypto.randomUUID();
}

export function startAnomia(settings: AnomiaSettings, ids: Array<string>): AnomiaMatch {
	const symbolCount = Math.min(
		12,
		Math.max(settings.wildcards ? 6 : 5, ids.length + (settings.wildcards ? 3 : 2)),
	);
	const deck = makeDeck(settings, symbolCount);
	const first = settings.mode === "table" ? 0 : Math.floor(Math.random() * ids.length);
	return {
		deck,
		board: {
			phase: "play",
			...settings,
			playerOrder: [...ids],
			filters: [...settings.filters],
			symbolCount,
			turn: crypto.randomUUID(),
			active: ids[first],
			drawCount: deck.length,
			players: ids,
			piles: Object.fromEntries(ids.map((id) => [id, []])),
			won: Object.fromEntries(ids.map((id) => [id, 0])),
		},
	};
}

export function drawAnomia(match: AnomiaMatch, turn: string, id: string) {
	const board = match.board;
	if (board.phase !== "play" || board.turn !== turn || board.active !== id) {
		return "目前不能翻牌";
	}
	const card = match.deck.pop();
	if (!card) {
		board.phase = "finished";
		board.turn = crypto.randomUUID();
		return;
	}
	board.piles[id].push(card);
	board.drawCount = match.deck.length;
	const index = board.players.indexOf(id);
	board.active = board.players[(index + 1) % board.players.length];
	detectDuel(match);
	return;
}

export function resolveAnomia(match: AnomiaMatch, turn: string, winner: string, reporter: string) {
	const board = match.board;
	const duel = board.duel;
	if (
		board.phase !== "duel" ||
		board.turn !== turn ||
		!duel ||
		!duel.includes(reporter) ||
		!duel.includes(winner)
	) {
		return "目前沒有可判定的對決";
	}
	const loser = duel[0] === winner ? duel[1] : duel[0];
	board.piles[loser].pop();
	board.won[winner]++;
	detectDuel(match, true);
	return;
}

export function removeAnomiaSeat(match: AnomiaMatch, id: string) {
	const board = match.board;
	const index = board.players.indexOf(id);
	if (index < 0) {
		return;
	}
	board.players.splice(index, 1);
	delete board.piles[id];
	delete board.won[id];
	if (board.duel?.includes(id)) {
		delete board.duel;
	}
	if (board.active === id && board.players.length) {
		board.active = board.players[index % board.players.length];
	}
	if (board.players.length < 2) {
		board.phase = "finished";
		board.turn = crypto.randomUUID();
		return;
	}
	detectDuel(match);
}

export function anomiaSnapshot(match: AnomiaMatch): Anomia {
	const { players, piles, won, ...board } = match.board;
	return {
		...board,
		players: players.map((id) => ({
			id,
			top: piles[id]?.at(-1) ?? null,
			won: won[id] ?? 0,
		})),
	};
}
