import { exports } from "cloudflare:workers";
export { Room } from "./room";

export default {
	fetch(request: Request): Response | Promise<Response> {
		const url = new URL(request.url);
		const match = /^\/api\/rooms\/(new|[0-9]{4})$/.exec(url.pathname);
		if (!match) {
			return new Response("Not found", { status: 404 });
		}
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return new Response("WebSocket required", { status: 426 });
		}
		const origin = request.headers.get("Origin");
		if (origin && origin !== url.origin) {
			return new Response("Forbidden", { status: 403 });
		}
		const code =
			match[1] === "new"
				? String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000))
				: match[1];
		return exports.Room.getByName(code).fetch(request);
	},
} satisfies ExportedHandler;
