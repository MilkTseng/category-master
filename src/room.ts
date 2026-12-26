import { avatars, countdownMs, revealMs } from "./protocol";
import {
	topicCounts,
	advance,
	isWheelCommand,
	pool,
	play,
	removeSeat,
	syncWheelSeats,
	start,
	tick,
} from "./games/wheel";
import type { Match } from "./games/wheel";
import {
	anomiaTopicCounts,
	anomiaSnapshot,
	drawAnomia,
	isAnomiaCommand,
	pool as anomiaPool,
	removeAnomiaSeat,
	syncAnomiaSeats,
	resolveAnomia,
	tieAnomia,
	startAnomia,
} from "./games/anomia";
import type { AnomiaMatch } from "./games/anomia";
import { DurableObject } from "cloudflare:workers";
import { games } from "./games/registry";
import type { Game } from "./games/registry";
import type { Command, Update } from "./protocol";

type Member = {
	away?: boolean;
	ready: boolean;
	avatar: number;
	id: string;
	name: string;
	token: string;
	connection: string | null;
	expires: number;
};
type State = {
	matchId?: string;
	actingHost?: string;
	match?: Match;
	anomia?: AnomiaMatch;
	members: Array<Member>;
	game: Game | null;
	preview?: Game;
};
type Attachment = { key: string; create: boolean; deadline: number };
const grace = 5 * 60_000;

function running(state: State) {
	const board = state.anomia?.board ?? state.match?.board;
	return !!board && board.phase !== "finished";
}

function syncHost(state: State, online: ReadonlySet<string>) {
	if (!running(state)) {
		delete state.actingHost;
		delete state.matchId;
		return;
	}
	state.matchId ??= crypto.randomUUID();
	const owner = state.members[0];
	if (!owner || online.has(owner.id)) {
		delete state.actingHost;
		return;
	}
	const candidates = state.anomia?.board.players ?? Object.keys(state.match?.board.scores ?? {});
	if (
		!state.actingHost ||
		!candidates.includes(state.actingHost) ||
		!online.has(state.actingHost)
	) {
		const start = candidates.indexOf(state.actingHost ?? owner.id) + 1;
		state.actingHost = [...candidates.slice(start), ...candidates.slice(0, start)].find((id) =>
			online.has(id),
		);
	}
}

function resetGame(state: State, game: Game | null) {
	for (const member of state.members) {
		member.ready = false;
		member.away = false;
	}
	state.game = game;
	delete state.preview;
	delete state.match;
	delete state.anomia;
	delete state.actingHost;
	delete state.matchId;
}

function send(ws: WebSocket, data: Update) {
	if (ws.readyState === WebSocket.OPEN) {
		ws.send(JSON.stringify(data));
	}
}
function reject(ws: WebSocket, message: string) {
	send(ws, { type: "error", message });
	ws.close(4001, message);
}
function attachment(ws: WebSocket): Attachment {
	const info: unknown = ws.deserializeAttachment();
	if (
		info &&
		typeof info === "object" &&
		"key" in info &&
		typeof info.key === "string" &&
		"create" in info &&
		typeof info.create === "boolean" &&
		"deadline" in info &&
		typeof info.deadline === "number"
	) {
		return { key: info.key, create: info.create, deadline: info.deadline };
	}
	throw new Error("Missing socket attachment");
}

function isCommand(input: unknown): input is Command {
	if (!input || typeof input !== "object" || !("type" in input)) {
		return false;
	}
	switch (input.type) {
		case "enter":
			return (
				"name" in input &&
				typeof input.name === "string" &&
				(!("avatar" in input) ||
					(typeof input.avatar === "number" &&
						Number.isInteger(input.avatar) &&
						input.avatar >= 0 &&
						input.avatar < avatars.length))
			);
		case "away":
			return "away" in input && typeof input.away === "boolean";
		case "reorder":
			return (
				"matchId" in input &&
				typeof input.matchId === "string" &&
				"ids" in input &&
				Array.isArray(input.ids) &&
				input.ids.every((id: unknown) => typeof id === "string")
			);
		case "endGame":
			return "matchId" in input && typeof input.matchId === "string";
		case "ready":
			return "ready" in input && typeof input.ready === "boolean";
		case "resume":
			return "token" in input && typeof input.token === "string";
		case "select":
			return "game" in input && (input.game === null || games.some((g) => g.id === input.game));
		case "leave":
			return true;
		default:
			return isWheelCommand(input) || isAnomiaCommand(input);
	}
}
export class Room extends DurableObject {
	private get code() {
		const code = this.ctx.id.name;
		if (!code) {
			throw new Error("Expected a named room");
		}
		return code;
	}
	private get state(): State {
		return this.ctx.storage.kv.get<State>("room") ?? { members: [], game: null };
	}

	fetch(request: Request) {
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({
			key: crypto.randomUUID(),
			create: new URL(request.url).pathname.endsWith("/new"),
			deadline: Date.now() + 10_000,
		} satisfies Attachment);
		this.schedule(this.state);
		return new Response(null, { status: 101, webSocket: client });
	}

	webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
		if (ws.readyState !== WebSocket.OPEN) {
			return;
		}
		if (typeof raw !== "string" || raw.length > 512) {
			return reject(ws, "訊息格式錯誤");
		}
		let cmd: unknown;
		try {
			cmd = JSON.parse(raw);
		} catch {
			return reject(ws, "無法讀取訊息");
		}
		if (!isCommand(cmd)) {
			return reject(ws, "無效的指令");
		}
		const info = attachment(ws);
		const state = this.state;
		const player = state.members.find((m) => m.connection === info.key);
		if (!player) {
			if (!info.deadline || info.deadline <= Date.now()) {
				return reject(ws, "連線逾時，請再試一次");
			}
			return this.enter(ws, info, state, cmd);
		}
		const managesGame = player.id === (state.actingHost ?? state.members[0].id) && !player.away;
		if (cmd.type === "reorder") {
			if (!running(state) || cmd.matchId !== state.matchId) {
				return send(ws, { type: "error", message: "本局已結束" });
			}
			if (!managesGame) {
				return send(ws, { type: "error", message: "只有目前的房主能修改玩家順序" });
			}
			const cards = state.anomia?.board;
			const wheel = state.match?.board;
			const ids = cards?.players ?? Object.keys(wheel?.scores ?? {});
			const order = new Set(cmd.ids);
			if (cmd.ids.length !== ids.length || !ids.every((id) => order.has(id))) {
				return send(ws, { type: "error", message: "玩家已變動，請重新調整順序" });
			}
			if (cards) {
				cards.players = [...cmd.ids];
				cards.playerOrder = [...cmd.ids];
			}
			if (wheel) {
				wheel.scores = Object.fromEntries(cmd.ids.map((id) => [id, wheel.scores[id]]));
			}
		} else if (cmd.type === "endGame") {
			if (!running(state) || cmd.matchId !== state.matchId) {
				return send(ws, { type: "error", message: "本局已結束" });
			}
			if (!managesGame) {
				return send(ws, { type: "error", message: "只有目前的房主能結束遊戲" });
			}
			resetGame(state, state.game);
		} else if (cmd.type === "leave") {
			state.members = state.members.filter((m) => m !== player);
			ws.close(1000, "left");
		} else if (cmd.type === "away") {
			player.away = cmd.away && running(state);
		} else if (cmd.type === "ready") {
			if (
				(state.game !== "letter-wheel" && state.game !== "word-turn") ||
				state.match ||
				state.anomia ||
				player === state.members[0]
			) {
				return send(ws, { type: "error", message: "目前無法變更準備狀態" });
			}
			player.ready = cmd.ready;
		} else if (cmd.type === "select") {
			if (player !== state.members[0]) {
				return send(ws, { type: "error", message: "只有房主能切換遊戲" });
			}
			if (running(state)) {
				return send(ws, { type: "error", message: "遊戲進行中" });
			}
			if (cmd.game && !games.some((g) => g.id === cmd.game && g.available)) {
				resetGame(state, null);
				state.preview = cmd.game;
			} else {
				resetGame(state, cmd.game);
			}
		} else if (isWheelCommand(cmd) && state.game === "letter-wheel") {
			const now = Date.now();
			if (state.match && tick(state.match, now)) {
				return this.publish(state);
			}
			if (cmd.type === "start") {
				if (player !== state.members[0] || state.match) {
					return send(ws, { type: "error", message: "只有房主能在準備時開始" });
				}
				const ids = state.members.filter((m) => m.connection).map((m) => m.id);
				if (ids.length < 2) {
					return send(ws, { type: "error", message: "至少需要 2 位在線玩家" });
				}
				if (state.members.slice(1).some((m) => !m.connection || !m.ready)) {
					return send(ws, { type: "error", message: "請等待所有玩家準備" });
				}
				if (pool(cmd).length < cmd.rounds) {
					return send(ws, { type: "error", message: "可用題目不足，請減少局數或更換題庫" });
				}
				state.match = start(cmd, ids, now);
				for (const member of state.members) {
					member.ready = false;
				}
			} else if (cmd.type === "next") {
				if (!state.match || !advance(state.match, cmd.turn, managesGame, now)) {
					return send(ws, { type: "error", message: "請等待房主進入下一題" });
				}
			} else if (state.match) {
				const message = play(state.match.board, cmd, player.id, now, managesGame);
				if (message) {
					return send(ws, { type: "error", message });
				}
			}
		} else if (isAnomiaCommand(cmd) && state.game === "word-turn") {
			if (cmd.type === "anomiaStart") {
				if (player !== state.members[0] || state.match || state.anomia) {
					return send(ws, { type: "error", message: "只有房主能在準備時開始" });
				}
				const ids = state.members.filter((m) => m.connection).map((m) => m.id);
				if (ids.length < 2) {
					return send(ws, { type: "error", message: "至少需要 2 位在線玩家" });
				}
				if (state.members.slice(1).some((m) => !m.connection || !m.ready)) {
					return send(ws, { type: "error", message: "請等待所有玩家準備" });
				}
				if (
					cmd.playerOrder.length !== ids.length ||
					!ids.every((id) => cmd.playerOrder.includes(id))
				) {
					return send(ws, { type: "error", message: "玩家順序與房間玩家不符" });
				}
				if (anomiaPool(cmd).length < cmd.questions) {
					return send(ws, { type: "error", message: "題庫題數不足，請增加分類或減少題數" });
				}
				const match = startAnomia(cmd, cmd.mode === "table" ? cmd.playerOrder : ids);
				match.board.startsAt = Date.now() + countdownMs;
				state.anomia = match;
				for (const member of state.members) {
					member.ready = false;
				}
			} else if (!state.anomia) {
				return send(ws, { type: "error", message: "遊戲尚未開始" });
			} else if (cmd.type === "anomiaDraw") {
				const message = drawAnomia(state.anomia, cmd.turn, player.id);
				if (message) {
					return send(ws, { type: "error", message });
				}
			} else {
				const message =
					cmd.type === "anomiaResult"
						? resolveAnomia(state.anomia, cmd.turn, cmd.winner, player.id)
						: tieAnomia(state.anomia, cmd.turn, player.id, cmd.type);
				if (message) {
					return send(ws, { type: "error", message });
				}
			}
		} else {
			return send(ws, { type: "error", message: "不支援的操作" });
		}
		this.publish(state);
	}

	private enter(ws: WebSocket, info: Attachment, state: State, cmd: Command) {
		if (info.create && state.members.length) {
			return reject(ws, "房號已被使用，請重新建立");
		}
		if (!info.create && !state.members.length) {
			return reject(ws, "找不到房間，請確認房間代碼");
		}
		let member: Member;
		if (cmd.type === "resume" && !info.create) {
			const existing = state.members.find((m) => m.token === cmd.token);
			if (!existing || (!existing.connection && existing.expires <= Date.now())) {
				return reject(ws, "重連已逾時，請重新加入");
			}
			member = existing;
			for (const old of this.ctx.getWebSockets()) {
				if (attachment(old).key === member.connection) {
					old.close(4002, "replaced");
				}
			}
		} else if (cmd.type === "enter") {
			const name = cmd.name.trim().normalize("NFC");
			if (!name || name.length > 12 || /[\p{Cc}\p{Bidi_Control}]/u.test(name)) {
				return reject(ws, "暱稱請輸入 1 至 12 個字");
			}
			if (state.members.some((m) => m.name === name)) {
				return reject(ws, "暱稱已被使用，請換一個");
			}
			if (state.members.length >= 16) {
				return reject(ws, "房間已滿");
			}
			member = {
				ready: false,
				avatar: cmd.avatar ?? state.members.length % avatars.length,
				id: crypto.randomUUID(),
				token: crypto.randomUUID(),
				name,
				connection: null,
				expires: 0,
			};
			state.members.push(member);
		} else {
			return reject(ws, "請先加入房間");
		}
		member.away = false;
		member.connection = info.key;
		member.expires = 0;
		ws.serializeAttachment({ ...info, deadline: 0 });
		send(ws, {
			type: "welcome",
			id: member.id,
			session: { code: this.code, token: member.token },
		});
		this.publish(state);
	}

	webSocketClose(ws: WebSocket) {
		const state = this.state;
		const key = attachment(ws).key;
		const player = state.members.find((m) => m.connection === key);
		if (!player) {
			return;
		}
		player.connection = null;
		player.ready = false;
		player.expires = Date.now() + grace;
		this.publish(state);
	}
	webSocketError(ws: WebSocket) {
		this.webSocketClose(ws);
	}

	alarm() {
		const now = Date.now();
		for (const ws of this.ctx.getWebSockets()) {
			const { deadline } = attachment(ws);
			if (deadline && deadline <= now) {
				ws.close(4001, "timeout");
			}
		}
		const state = this.state;
		state.members = state.members.filter((m) => m.connection || m.expires > now);
		this.publish(state);
	}

	private schedule(state: State) {
		const deadlines = state.members.map((m) => m.expires);
		if (state.match) {
			deadlines.push(state.match.board.deadline);
		}
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState === WebSocket.OPEN) {
				deadlines.push(attachment(ws).deadline);
			}
		}
		const next = Math.min(...deadlines.filter(Boolean));
		if (Number.isFinite(next)) {
			this.ctx.waitUntil(this.ctx.storage.setAlarm(next));
		} else {
			this.ctx.waitUntil(this.ctx.storage.deleteAlarm());
		}
	}

	private publish(state: State) {
		// The first remaining seat owns the room. Never broadcast resume tokens.
		const players = state.members.map(({ id, name, connection, avatar, ready, away }) => ({
			ready: !!ready,
			avatar: avatar ?? 0,
			id,
			name,
			online: !!connection && !away,
		}));
		const online = new Set(players.filter((p) => p.online).map((p) => p.id));
		const now = Date.now();
		if (state.match) {
			const board = state.match.board;
			for (const id of Object.keys(board.scores)) {
				if (!players.some((p) => p.id === id)) {
					removeSeat(board, id, now);
				}
			}
			if (Object.keys(board.scores).length < 2) {
				resetGame(state, state.game);
			} else {
				tick(state.match, now);
				syncWheelSeats(board, online, now);
			}
		}
		if (state.anomia) {
			const currentIds = new Set(players.map((p) => p.id));
			for (const id of state.anomia.board.players.filter((id) => !currentIds.has(id))) {
				removeAnomiaSeat(state.anomia, id);
			}
			if (state.anomia.board.players.length < 2) {
				resetGame(state, state.game);
			} else {
				syncAnomiaSeats(state.anomia, online);
			}
		}
		if (!running(state)) {
			state.members.forEach((member, index) => {
				member.away = false;
				players[index].online = !!member.connection;
			});
		}
		syncHost(state, online);
		if (players.length) {
			this.ctx.storage.kv.put("room", state);
			const wheel = state.match?.board;
			const startsAt =
				wheel?.phase === "intro" && wheel.round === 1
					? wheel.deadline - revealMs
					: state.anomia?.board.startsAt;
			const room = {
				...(startsAt && startsAt > now ? { startsAt } : null),
				code: this.code,
				host: players[0].id,
				actingHost: state.actingHost,
				matchId: state.matchId,
				players,
				game: state.game,
				preview: state.preview,
				...(state.game === "letter-wheel" && !state.match ? { topicCounts } : null),
				...(state.game === "word-turn" && !state.anomia ? { anomiaTopicCounts } : null),
				...(state.match ? { wheel: state.match.board, now } : null),
			};
			for (const ws of this.ctx.getWebSockets()) {
				const member = state.members.find((m) => m.connection === attachment(ws).key);
				if (member) {
					send(ws, {
						type: "state",
						room: state.anomia
							? { ...room, anomia: anomiaSnapshot(state.anomia, member.id), now }
							: room,
					});
				}
			}
		} else {
			this.ctx.storage.kv.delete("room");
		}
		this.schedule(state);
	}
}
