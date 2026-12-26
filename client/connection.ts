import type { Command, Session, Update } from "../src/protocol";

const key = "category-master.session";
let socket: WebSocket | undefined;
let retry = 0;
let timer: number;
function readSession(storage: Storage): Session | null {
	let value: unknown;
	try {
		value = JSON.parse(storage.getItem(key) ?? "null");
	} catch {
		return null;
	}
	if (
		value &&
		typeof value === "object" &&
		"code" in value &&
		typeof value.code === "string" &&
		/^[0-9]{4}$/.test(value.code) &&
		"token" in value &&
		typeof value.token === "string"
	) {
		return { code: value.code, token: value.token };
	}
	return null;
}
// Only restore the last browser session if another tab isn't using it.
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(key) : null;
channel?.addEventListener("message", ({ data }) => {
	if (data === "check") {
		const session = readSession(sessionStorage);
		if (session) {
			channel.postMessage(session.code);
		}
	}
});

export async function saved(invite?: string): Promise<Session | null> {
	const tab = readSession(sessionStorage);
	if (tab && (!invite || tab.code === invite)) {
		return tab;
	}
	const last = readSession(localStorage);
	if (!last || (invite && last.code !== invite)) {
		return null;
	}
	if (channel) {
		let active = false;
		const check = (event: MessageEvent) => {
			if (event.data === last.code) {
				active = true;
			}
		};
		channel.addEventListener("message", check);
		channel.postMessage("check");
		await new Promise<void>((resolve) => {
			window.setTimeout(resolve, 200);
		});
		channel.removeEventListener("message", check);
		if (active || readSession(localStorage)?.token !== last.token) {
			return null;
		}
	}
	sessionStorage.setItem(key, JSON.stringify(last));
	return last;
}

export function send(cmd: Command) {
	if (socket?.readyState === WebSocket.OPEN) {
		socket.send(JSON.stringify(cmd));
	}
}

export function disconnect(replaced = false) {
	clearTimeout(timer);
	const tab = readSession(sessionStorage);
	if (!replaced && tab && readSession(localStorage)?.token === tab.token) {
		localStorage.removeItem(key);
	}
	sessionStorage.removeItem(key);
	const old = socket;
	socket = undefined;
	// Let the server process leave before completing the closing handshake.
	if (old?.readyState === WebSocket.OPEN) {
		window.setTimeout(() => old.close(), 2000);
	} else {
		old?.close();
	}
}

export function connect(
	code: string,
	first: Command,
	receive: (data: Update) => void,
	closed: (retrying: boolean, reason: string) => void,
) {
	clearTimeout(timer);
	const url = new URL("/api/rooms/" + code, location.href);
	url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
	const ws = new WebSocket(url);
	socket = ws;
	let message = "";
	timer = window.setTimeout(() => ws.close(), 10_000);
	ws.onopen = () => {
		if (ws === socket) {
			send(first);
		}
	};
	ws.onmessage = (event) => {
		if (ws !== socket) {
			return;
		}
		if (typeof event.data !== "string") {
			return;
		}
		const data: unknown = JSON.parse(event.data);
		if (!isUpdate(data)) {
			return;
		}
		if (data.type === "welcome") {
			clearTimeout(timer);
			const value = JSON.stringify(data.session);
			sessionStorage.setItem(key, value);
			try {
				localStorage.setItem(key, value);
			} catch {
				// Keep tab-level reconnection when persistent storage is full.
			}
			retry = 0;
		}
		if (data.type === "error") {
			message = data.message;
		}
		receive(data);
	};
	ws.onclose = (event) => {
		if (ws !== socket) {
			return;
		}
		clearTimeout(timer);
		const session = readSession(sessionStorage);
		if (session && event.code !== 4001 && event.code !== 4002) {
			closed(true, "正在重新連線…");
			timer = window.setTimeout(
				() => connect(session.code, { type: "resume", token: session.token }, receive, closed),
				Math.min(500 * 2 ** retry++, 5000),
			);
		} else {
			disconnect(event.code === 4002);
			closed(false, event.code === 4002 ? "已在其他分頁連線" : message || "無法連線，請再試一次");
		}
	};
}

function isUpdate(value: unknown): value is Update {
	if (!value || typeof value !== "object" || !("type" in value)) {
		return false;
	}
	switch (value.type) {
		case "error":
			return "message" in value && typeof value.message === "string";
		case "welcome":
			return "session" in value && "id" in value;
		case "state":
			return "room" in value;
		default:
			return false;
	}
}
