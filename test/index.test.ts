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
			anomia: {
				phase: "play",
				mode: "table",
				playerOrder: [String(b.id), String(a.id)],
				questions: 25,
				symbolCount: 6,
				drawCount: 33,
			},
		},
	});
	expect.assert(hasAnomiaState(started));
	expect(JSON.stringify(started)).not.toContain('"deck"');
	expect(await b.read()).toEqual(started);

	const board = started.room.anomia;
	const drawer = board.active === a.id ? a : b;
	const observer = drawer === a ? b : a;
	drawer.send({ type: "anomiaDraw", turn: board.turn });
	const afterDraw = await drawer.read();
	expect.assert(hasAnomiaState(afterDraw));
	expect(afterDraw.room.anomia.drawCount).toBe(board.drawCount - 1);
	expect(await observer.read()).toEqual(afterDraw);
	a.send({ type: "leave" });
	b.send({ type: "leave" });
});
