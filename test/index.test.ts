import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";
import type { Anomia, Command } from "../src/protocol";

function hasAnomiaState(
	value: unknown,
): value is { room: { anomia: Pick<Anomia, "active" | "turn" | "drawCount"> } } {
	if (!value || typeof value !== "object" || !("room" in value)) {
		return false;
	}
	const room = value.room;
	if (!room || typeof room !== "object" || !("anomia" in room)) {
		return false;
	}
	const board = room.anomia;
	return (
		!!board &&
		typeof board === "object" &&
		"active" in board &&
		typeof board.active === "string" &&
		"turn" in board &&
		typeof board.turn === "string" &&
		"drawCount" in board &&
		typeof board.drawCount === "number"
	);
}

async function open(code = "new") {
	const response = await exports.default.fetch("https://example.com/api/rooms/" + code, {
		headers: { Upgrade: "websocket" },
	});
	const ws = response.webSocket;
	if (!ws) {
		throw new Error("Upgrade failed: " + response.status);
	}
	const inbox = new ReadableStream<string>({
		start(controller) {
			ws.addEventListener("message", (event) => controller.enqueue(String(event.data)));
			ws.addEventListener("close", () => controller.close());
			ws.accept();
		},
	}).getReader();
	return {
		send(command: Command) {
			ws.send(JSON.stringify(command));
		},
		async read() {
			const { value } = await inbox.read();
			if (!value) {
				throw new Error("Socket closed");
			}
			const parsed: unknown = JSON.parse(value);
			return parsed;
		},
		close() {
			ws.close();
		},
	};
}

async function enter(name: string, code?: string, avatar = 0) {
	const client = await open(code);
	client.send({ type: "enter", name, avatar });
	const welcome = await client.read();
	expect.assert(welcome && typeof welcome === "object" && "session" in welcome && "id" in welcome);
	const session = welcome.session;
	expect.assert(
		session &&
			typeof session === "object" &&
			"code" in session &&
			typeof session.code === "string" &&
			"token" in session &&
			typeof session.token === "string",
	);
	const state = await client.read();
	return { ...client, code: session.code, token: session.token, id: welcome.id, state };
}

it("synchronizes players and games, checks host privileges and transfers ownership", async () => {
	const a = await enter("甲");
	expect(a.code).toMatch(/^\d{4}$/);
	const b = await enter("乙", a.code);
	expect(await a.read()).toEqual(b.state);
	expect(b.state).toMatchObject({
		room: { host: a.id, players: [{ name: "甲" }, { name: "乙" }] },
	});
	expect(JSON.stringify(b.state)).not.toContain(a.token);
	b.send({ type: "select", game: "word-turn" });
	expect(await b.read()).toMatchObject({ type: "error" });
	a.send({ type: "select", game: "quick-answer" });
	const preview = await a.read();
	expect(preview).toMatchObject({ room: { game: null, preview: "quick-answer" } });
	expect(await b.read()).toEqual(preview);
	a.send({ type: "select", game: "word-turn" });
	const anomia = await a.read();
	expect(anomia).toMatchObject({ room: { game: "word-turn" } });
	expect(await b.read()).toEqual(anomia);
	a.send({ type: "select", game: "letter-wheel" });
	const stage = await a.read();
	expect(stage).toMatchObject({ room: { game: "letter-wheel" } });
	expect(await b.read()).toEqual(stage);
	a.send({ type: "leave" });
	expect(await b.read()).toMatchObject({ room: { host: b.id, players: [{ name: "乙" }] } });
	b.send({ type: "select", game: null });
	expect(await b.read()).toMatchObject({ room: { game: null } });
	b.send({ type: "leave" });
});

it("resumes the same seat without admitting a duplicate or an invalid token", async () => {
	const a = await enter("玩家", undefined, 6);
	expect(a.state).toMatchObject({ room: { players: [{ avatar: 6 }] } });
	const other = await open(a.code);
	other.send({ type: "enter", name: "玩家" });
	expect(await other.read()).toMatchObject({ type: "error" });
	const invalid = await open(a.code);
	invalid.send({ type: "resume", token: "invalid" });
	expect(await invalid.read()).toMatchObject({ type: "error" });
	a.close();
	const resumed = await open(a.code);
	resumed.send({ type: "resume", token: a.token });
	expect(await resumed.read()).toMatchObject({ id: a.id });
	expect(await resumed.read()).toEqual(a.state);
	resumed.send({ type: "leave" });
});

it("cannot join a nonexistent room", async () => {
	const client = await open("0000");
	client.send({ type: "enter", name: "甲" });
	expect(await client.read()).toMatchObject({ type: "error" });
});

it("isolates separate rooms and rejects cross-origin upgrades", async () => {
	const response = await exports.default.fetch("https://example.com/api/rooms/new", {
		headers: { Upgrade: "websocket", Origin: "https://other.example.com" },
	});
	expect(response.status).toBe(403);
	const a = await enter("甲");
	const b = await enter("甲");
	expect(b.code).not.toBe(a.code);
	const wrong = await open(b.code);
	wrong.send({ type: "resume", token: a.token });
	expect(await wrong.read()).toMatchObject({ type: "error" });
	a.send({ type: "select", game: "word-turn" });
	expect(await a.read()).toMatchObject({ room: { game: "word-turn" } });
	b.send({ type: "select", game: "letter-wheel" });
	expect(await b.read()).toMatchObject({ room: { game: "letter-wheel" } });
	a.send({ type: "leave" });
	b.send({ type: "leave" });
});

it("keeps the host and players in the match until results", async () => {
	const a = await enter("甲");
	const b = await enter("乙", a.code, 5);
	expect(await a.read()).toMatchObject({ room: { players: [{ avatar: 0 }, { avatar: 5 }] } });
	a.send({ type: "select", game: "letter-wheel" });
	await a.read();
	const begin = {
		type: "start",
		language: "zh",
		filters: ["一般主題廣泛", "一般主題中等"],
		seconds: 30,
		rounds: 1,
	} satisfies Command;
	a.send(begin);
	expect(await a.read()).toMatchObject({ type: "error", message: "請等待所有玩家準備" });
	a.send({ type: "ready", ready: true });
	expect(await a.read()).toMatchObject({ type: "error" });
	for (const ready of [true, false, true]) {
		b.send({ type: "ready", ready });
		expect(await a.read()).toMatchObject({ room: { players: [{ ready: false }, { ready }] } });
	}
	a.send(begin);
	expect(await a.read()).toMatchObject({ room: { wheel: { phase: "intro" } } });
	a.send({ type: "select", game: null });
	expect(await a.read()).toMatchObject({ type: "error", message: "遊戲進行中" });
	a.send({ type: "leave" });
	b.send({ type: "leave" });
});

it("starts Anomia after readiness and synchronizes draws without exposing the deck", async () => {
	const a = await enter("甲");
	const b = await enter("乙", a.code);
	await a.read();
	a.send({ type: "select", game: "word-turn" });
	await a.read();
	await b.read();
	const anomiaSettings = {
		type: "anomiaStart",
		mode: "table",
		playerOrder: [String(b.id), String(a.id)],
		language: "zh",
		filters: ["一般主題廣泛", "一般主題中等"],
		questions: 25,
		wildcards: true,
	} satisfies Command;
	a.send(anomiaSettings);
	expect(await a.read()).toMatchObject({ type: "error", message: "請等待所有玩家準備" });
	b.send({ type: "ready", ready: true });
	await a.read();
	await b.read();
	a.send(anomiaSettings);
	const started = await a.read();
	expect(started).toMatchObject({
		room: {
			game: "word-turn",
			startsAt: expect.any(Number),
			anomia: {
				phase: "play",
				mode: "table",
				playerOrder: [String(b.id), String(a.id)],
				questions: 25,
				symbolCount: 6,
				drawCount: 28,
			},
		},
	});
	expect.assert(hasAnomiaState(started));
	expect(JSON.stringify(started)).not.toContain('"deck"');
	expect(await b.read()).toEqual(started);

	const board = started.room.anomia;
	expect.assert("matchId" in started.room && typeof started.room.matchId === "string");
	const reorder = {
		type: "reorder",
		matchId: started.room.matchId,
		ids: [String(a.id), String(b.id)],
	} satisfies Command;
	b.send(reorder);
	expect(await b.read()).toMatchObject({ type: "error" });
	a.send({ ...reorder, ids: [String(a.id), String(a.id)] });
	expect(await a.read()).toMatchObject({ type: "error" });
	a.send(reorder);
	const reordered = await a.read();
	expect(reordered).toMatchObject({
		room: {
			anomia: {
				playerOrder: reorder.ids,
				players: [{ id: a.id }, { id: b.id }],
				turn: board.turn,
				active: board.active,
				drawCount: board.drawCount,
			},
		},
	});
	expect(await b.read()).toEqual(reordered);
	const drawer = board.active === a.id ? a : b;
	const observer = drawer === a ? b : a;
	drawer.send({ type: "anomiaDraw", turn: board.turn });
	expect(await drawer.read()).toMatchObject({ type: "error", message: "倒數結束後才能翻牌" });
	await new Promise<void>((resolve) => {
		setTimeout(resolve, 3700);
	});
	drawer.send({ type: "anomiaDraw", turn: board.turn });
	const afterDraw = await drawer.read();
	expect.assert(hasAnomiaState(afterDraw));
	expect(afterDraw.room.anomia.drawCount).toBe(board.drawCount - 1);
	expect(await observer.read()).toEqual(afterDraw);
	const active = afterDraw.room.anomia.active === a.id ? a : b;
	const next = active === a ? b : a;
	active.send({ type: "away", away: true });
	const skipped = await next.read();
	expect(skipped).toMatchObject({ room: { anomia: { active: next.id, drawCount: 27 } } });
	expect(await active.read()).toEqual(skipped);
	active.send({ type: "away", away: false });
	const resumed = await next.read();
	expect(resumed).toMatchObject({
		room: {
			players: [{ online: true }, { online: true }],
			anomia: { active: next.id, drawCount: 27 },
		},
	});
	expect(await active.read()).toEqual(resumed);
	a.send({ type: "select", game: null });
	expect(await a.read()).toMatchObject({ type: "error", message: "遊戲進行中" });
	expect.assert("matchId" in started.room && typeof started.room.matchId === "string");
	a.send({ type: "away", away: true });
	expect(await a.read()).toMatchObject({ room: { actingHost: b.id } });
	await b.read();
	b.send({ type: "endGame", matchId: started.room.matchId });
	const ended = await a.read();
	expect(ended).toMatchObject({ room: { game: "word-turn", host: a.id } });
	expect(ended).not.toHaveProperty("room.anomia");
	expect(await b.read()).toEqual(ended);
	a.close();
	b.close();
});

it("keeps other players on results when a guest tries to reset the room", async () => {
	const host = await enter("甲");
	const guest = await enter("乙", host.code);
	await host.read();
	const sync = async () => {
		const state = await host.read();
		expect(await guest.read()).toEqual(state);
		return state;
	};
	host.send({ type: "select", game: "word-turn" });
	await sync();
	guest.send({ type: "ready", ready: true });
	await sync();
	host.send({
		type: "anomiaStart",
		mode: "table",
		playerOrder: [String(host.id), String(guest.id)],
		language: "zh-cn-en",
		filters: ["一般主題廣泛", "一般主題中等"],
		questions: 25,
		wildcards: true,
	});
	let state = await sync();
	guest.send({ type: "select", game: null });
	expect(await guest.read()).toMatchObject({ type: "error" });
	await new Promise<void>((resolve) => {
		setTimeout(resolve, 3700);
	});
	for (let i = 0; i < 60; i++) {
		expect.assert(hasAnomiaState(state));
		const board = state.room.anomia;
		expect.assert("phase" in board);
		if (board.phase === "finished") {
			break;
		}
		if (board.phase === "duel") {
			host.send({ type: "anomiaResult", turn: board.turn, winner: String(host.id) });
		} else {
			(board.active === host.id ? host : guest).send({ type: "anomiaDraw", turn: board.turn });
		}
		state = await sync();
	}
	expect(state).toMatchObject({ room: { anomia: { phase: "finished" } } });
	guest.send({ type: "select", game: null });
	expect(await guest.read()).toMatchObject({ type: "error" });
	host.send({ type: "select", game: null });
	expect(await sync()).toMatchObject({ room: { game: null } });
	host.close();
	guest.close();
});

it("automatically delegates to the next player, replaces an absent delegate and restores the original host", async () => {
	const a = await enter("甲");
	const b = await enter("乙", a.code);
	await a.read();
	const c = await enter("丙", a.code);
	await a.read();
	await b.read();
	const sync = async () => {
		const state = await a.read();
		expect(await b.read()).toEqual(state);
		expect(await c.read()).toEqual(state);
		return state;
	};
	const begin = async () => {
		a.send({ type: "select", game: "letter-wheel" });
		await sync();
		for (const seat of [b, c]) {
			seat.send({ type: "ready", ready: true });
			await sync();
		}
		a.send({ type: "start", language: "zh", filters: ["一般主題廣泛"], seconds: 10, rounds: 2 });
		const state = await sync();
		expect.assert(
			state &&
				typeof state === "object" &&
				"room" in state &&
				state.room &&
				typeof state.room === "object" &&
				"matchId" in state.room &&
				typeof state.room.matchId === "string",
		);
		return state.room.matchId;
	};
	const matchId = await begin();
	const end = { type: "endGame", matchId } satisfies Command;
	b.send(end);
	expect(await b.read()).toMatchObject({ type: "error" });
	a.send({ type: "away", away: true });
	expect(await sync()).toMatchObject({ room: { actingHost: b.id, host: a.id, matchId } });
	const ids = [String(c.id), String(b.id), String(a.id)];
	b.send({ type: "reorder", matchId, ids });
	const reordered = await sync();
	expect.assert(
		reordered &&
			typeof reordered === "object" &&
			"room" in reordered &&
			reordered.room &&
			typeof reordered.room === "object" &&
			"wheel" in reordered.room &&
			reordered.room.wheel &&
			typeof reordered.room.wheel === "object" &&
			"scores" in reordered.room.wheel &&
			reordered.room.wheel.scores &&
			typeof reordered.room.wheel.scores === "object",
	);
	expect(Object.keys(reordered.room.wheel.scores)).toEqual(ids);
	c.send(end);
	expect(await c.read()).toMatchObject({ type: "error" });
	b.send({ type: "away", away: true });
	expect(await sync()).toMatchObject({ room: { actingHost: c.id, host: a.id } });
	b.send({ type: "away", away: false });
	expect(await sync()).toMatchObject({ room: { actingHost: c.id } });
	a.send({ type: "away", away: false });
	expect(await sync()).not.toHaveProperty("room.actingHost");
	c.send(end);
	expect(await c.read()).toMatchObject({ type: "error" });
	a.send(end);
	expect(await sync()).toMatchObject({ room: { game: "letter-wheel", host: a.id } });
	const next = await begin();
	expect(next).not.toBe(matchId);
	a.send(end);
	expect(await a.read()).toMatchObject({ type: "error" });
	a.send({ type: "away", away: true });
	expect(await sync()).toMatchObject({ room: { actingHost: b.id } });
	b.send({ type: "endGame", matchId: next });
	const lobby = await sync();
	expect(lobby).toMatchObject({
		room: {
			game: "letter-wheel",
			host: a.id,
			players: [
				{ online: true, ready: false },
				{ online: true, ready: false },
				{ online: true, ready: false },
			],
		},
	});
	expect(lobby).not.toHaveProperty("room.wheel");
	expect(lobby).not.toHaveProperty("room.actingHost");
	a.close();
	b.close();
	c.close();
});
