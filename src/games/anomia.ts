import { topicGameIds } from "./registry";
import { topicPool, countsFor } from "./topics";
import { isLanguage } from "../protocol";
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
	usedTopics?: Array<string>;
	lastTieTopic?: string;
	away?: Array<string>;
};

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
	if (c.type === "anomiaDraw" || c.type === "anomiaTie" || c.type === "anomiaTieDraw") {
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

export const pool = topicPool(topicGameIds["word-turn"]);
export const anomiaTopicCounts = countsFor(pool);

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
		const wildCount = Math.round(cards.length * 0.1);
		// Reserve a topic for the final draw so every wild has a follow-up.
		const last = cards.pop();
		for (let i = 0; i < wildCount; i++) {
			const first = Math.floor(Math.random() * symbolCount);
			let second = Math.floor(Math.random() * (symbolCount - 1));
			if (second >= first) {
				second++;
			}
			cards.push({ symbols: [first, second], wild: true });
		}
		if (last) {
			return [last, ...shuffle(cards)];
		}
	}
	return shuffle(cards);
}

function overlaps(a: AnomiaCard, b: AnomiaCard, wildPair?: [number, number]) {
	return a.symbols.some((first) =>
		b.symbols.some(
			(second) =>
				first === second ||
				(!!wildPair &&
					((first === wildPair[0] && second === wildPair[1]) ||
						(first === wildPair[1] && second === wildPair[0]))),
		),
	);
}

function findDuel(match: AnomiaMatch): [string, string] | undefined {
	// Only a topic draw can end the pending wild's extra draw.
	if (match.board.pendingWild) {
		return;
	}
	const { piles, wildPair } = match.board;
	const players = match.board.players.filter((id) => !match.away?.includes(id));
	for (let i = 0; i < players.length; i++) {
		const first = piles[players[i]]?.at(-1);
		if (!first) {
			continue;
		}
		for (let j = i + 1; j < players.length; j++) {
			const second = piles[players[j]]?.at(-1);
			if (second && overlaps(first, second, wildPair)) {
				return [players[i], players[j]];
			}
		}
	}
}

function detectDuel(match: AnomiaMatch, chain = false) {
	delete match.board.tiebreak;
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
	const first = Math.floor(Math.random() * ids.length);
	return {
		deck,
		usedTopics: deck.flatMap((card) => (card.topic ? [card.topic] : [])),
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
	if (board.startsAt && Date.now() < board.startsAt) {
		return "倒數結束後才能翻牌";
	}
	if (board.phase !== "play" || board.turn !== turn || board.active !== id) {
		return "目前不能翻牌";
	}
	const card = match.deck.pop();
	if (!card) {
		board.phase = "finished";
		board.turn = crypto.randomUUID();
		return;
	}
	if (card.wild) {
		const [first, second] = card.symbols;
		if (first === undefined || second === undefined) {
			throw new Error("Wild card must have two symbols");
		}
		board.wildPair = [first, second];
		board.pendingWild = card;
	} else {
		delete board.pendingWild;
		board.piles[id].push(card);
		const index = board.players.indexOf(id);
		board.active = board.players[(index + 1) % board.players.length];
	}
	board.drawCount = match.deck.length;
	detectDuel(match);
	return;
}

function canReveal(match: AnomiaMatch, id: string) {
	const { players, duel } = match.board;
	return players.includes(id) && !duel?.includes(id) && !match.away?.includes(id);
}

function assignTie(match: AnomiaMatch) {
	const b = match.board;
	const i = b.players.indexOf(b.active);
	const drawer = [...b.players.slice(i), ...b.players.slice(0, i)].find((id) =>
		canReveal(match, id),
	);
	// With no third player online, either duelist may reveal the shared topic.
	b.tiebreak = { drawer };
	b.turn = crypto.randomUUID();
}

function revealTie(match: AnomiaMatch) {
	const { board, deck } = match;
	const topics = pool(board);
	const reserved = new Set(
		[...deck, ...Object.values(board.piles).flat()].map((card) => card.topic),
	);
	const used = new Set(match.usedTopics);
	const fresh = topics.filter((topic) => !used.has(topic) && !reserved.has(topic));
	const previous = match.lastTieTopic;
	const fallback = topics.filter((topic) => !reserved.has(topic) && topic !== previous);
	const choices = fresh.length
		? fresh
		: fallback.length
			? fallback
			: topics.filter(
					(topic) =>
						topic !== previous &&
						!board.players.some((id) => board.piles[id].at(-1)?.topic === topic),
				);
	const topic = choices[Math.floor(Math.random() * choices.length)];
	if (!used.has(topic)) {
		(match.usedTopics ??= []).push(topic);
	}
	match.lastTieTopic = topic;
	board.tiebreak = { drawer: board.tiebreak?.drawer, topic, revealed: true };
	board.turn = crypto.randomUUID();
}

export function tieAnomia(
	match: AnomiaMatch,
	turn: string,
	id: string,
	action: "anomiaTie" | "anomiaTieDraw",
) {
	const { board } = match;
	if (board.phase !== "duel" || !board.duel || board.turn !== turn) {
		return "對決已更新";
	}
	const waiting = board.tiebreak && !board.tiebreak.topic;
	if (action === "anomiaTieDraw") {
		const drawer = board.tiebreak?.drawer;
		const allowed = drawer
			? drawer === id && canReveal(match, id)
			: board.duel.includes(id) && !match.away?.includes(id);
		if (!waiting || !allowed) {
			return "目前不能翻加賽題";
		}
		revealTie(match);
	} else {
		if (waiting || !board.duel.includes(id)) {
			return "目前不能判定平手";
		}
		assignTie(match);
	}
	return;
}

export function resolveAnomia(match: AnomiaMatch, turn: string, winner: string, reporter: string) {
	const board = match.board;
	const duel = board.duel;
	if (
		board.phase !== "duel" ||
		board.turn !== turn ||
		!duel ||
		(board.tiebreak && !board.tiebreak.topic) ||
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
	board.playerOrder = [...board.players];
	delete board.piles[id];
	delete board.won[id];
	if (board.duel?.includes(id)) {
		delete board.duel;
	}
	if (board.active === id && board.players.length) {
		delete board.pendingWild;
		board.active = board.players[index % board.players.length];
	}
	if (board.players.length < 2) {
		board.phase = "finished";
		board.turn = crypto.randomUUID();
		return;
	}
	if (!board.duel) {
		detectDuel(match);
	}
}

export function syncAnomiaSeats(match: AnomiaMatch, online: ReadonlySet<string>) {
	const board = match.board;
	if (board.phase === "finished") {
		return;
	}
	const away = board.players.filter((id) => !online.has(id));
	const returned = match.away?.some((id) => online.has(id));
	match.away = away;
	if (board.phase === "duel" && board.duel?.some((id) => !online.has(id))) {
		detectDuel(match);
	} else if (returned && board.phase === "play" && findDuel(match)) {
		detectDuel(match);
	}
	if (board.tiebreak?.drawer && !canReveal(match, board.tiebreak.drawer)) {
		if (board.tiebreak.topic) {
			board.tiebreak.drawer = board.players.find((id) => canReveal(match, id));
		} else {
			assignTie(match);
		}
	}
	if (board.phase !== "play" || online.has(board.active)) {
		return;
	}
	const index = board.players.indexOf(board.active);
	for (let step = 1; step < board.players.length; step++) {
		const next = board.players[(index + step) % board.players.length];
		if (online.has(next)) {
			board.active = next;
			delete board.pendingWild;
			board.turn = crypto.randomUUID();
			return;
		}
	}
}

export function anomiaSnapshot(match: AnomiaMatch, viewer?: string): Anomia {
	const { players, piles, won, ...board } = match.board;
	return {
		...board,
		...(board.tiebreak &&
		(board.tiebreak.drawer
			? board.tiebreak.drawer !== viewer
			: viewer !== undefined && !board.duel?.includes(viewer))
			? { tiebreak: { drawer: board.tiebreak.drawer, revealed: board.tiebreak.revealed } }
			: null),
		players: players.map((id) => ({ id, top: piles[id]?.at(-1) ?? null, won: won[id] ?? 0 })),
	};
}
