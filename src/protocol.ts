import type { Game } from "./games/registry";

export const avatars = [
	["•ᴗ•", "pink", "粉紅微笑"],
	["ᵔᴗᵔ", "mint", "薄荷開心"],
	["-ᴗ-", "gold", "黃色瞇眼"],
	["•ω•", "lilac", "紫色小貓"],
	["title-smile", "pink", "粉紅開口笑"],
	["title-wink", "mint", "薄荷眨眼"],
	["◕‿◕", "gold", "黃色大眼"],
	["•﹏•", "lilac", "紫色緊張"],
] as const;
export const categories = ["一般主題", "創意主題"];
export const breadths = ["廣泛", "中等", "特定", "未分類"];
export const filters = categories.flatMap((category) => breadths.map((b) => category + b));
export type Player = { avatar: number; id: string; name: string; ready: boolean; online: boolean };
export const languageSets = {
	zh: ["zh"],
	cn: ["cn"],
	en: ["en"],
	"zh-cn": ["zh", "cn"],
	"zh-en": ["zh", "en"],
	"cn-en": ["cn", "en"],
	"zh-cn-en": ["zh", "cn", "en"],
} as const;
export type Languages = keyof typeof languageSets;
export function isLanguage(value: unknown): value is Languages {
	return typeof value === "string" && Object.hasOwn(languageSets, value);
}
export function keyboard(language: Languages) {
	return language === "en" ? "en" : "zh";
}
export type Snapshot = {
	startsAt?: number;
	code: string;
	players: Array<Player>;
	host: string;
	actingHost?: string;
	matchId?: string;
	game: Game | null;
	preview?: Game;
	wheel?: Wheel;
	anomia?: Anomia;
	topicCounts?: Record<Languages, Record<string, number>>;
	anomiaTopicCounts?: Record<Languages, Record<string, number>>;
	now?: number;
};
export type Session = { code: string; token: string };
export type Command =
	| WheelCommand
	| AnomiaCommand
	| { type: "enter"; name: string; avatar?: number }
	| { type: "resume"; token: string }
	| { type: "select"; game: Game | null }
	| { type: "ready"; ready: boolean }
	| { type: "away"; away: boolean }
	| { type: "reorder"; matchId: string; ids: Array<string> }
	| { type: "endGame"; matchId: string }
	| { type: "leave" };
export type Update =
	| { type: "welcome"; session: Session; id: string }
	| { type: "state"; room: Snapshot }
	| { type: "error"; message: string };

export const rows = {
	zh: ["ㄅㄆㄇㄈ", "ㄉㄊㄋㄌ", "ㄍㄎㄏ", "ㄐㄑㄒ", "ㄓㄔㄕㄖ", "ㄗㄘㄙ", "ㄧㄨㄩ"],
	en: ["ABCD", "EFG", "HIJK", "LMNOP", "QRS", "TUV", "WXYZ"],
};
export const alphabets = {
	zh: rows.zh.join(""),
	en: rows.en.join(""),
};
export const anomiaQuestionCounts = [25, 50, 75, 100, 125, 150, 175, 200] as const;
export type Settings = {
	language: Languages;
	filters: Array<string>;
	seconds: number;
	rounds: number;
};
export type WheelCommand =
	| ({ type: "start" } & Settings)
	| { type: "answer"; turn: string; letter: string; text: string }
	| { type: "cancelChallenge"; turn: string }
	| { type: "next"; turn: string }
	| { type: "challenge"; turn: string }
	| { type: "vote"; turn: string; invalid: boolean };
export type Answer = {
	id: string;
	letter: string;
	text: string;
	remaining: number;
	reviewed: boolean;
};
export const countdownMs = 3600;
export const revealMs = 1900;
export type Wheel = Settings & {
	phase: "intro" | "play" | "review" | "vote" | "break" | "finished";
	turn: string;
	active: string;
	deadline: number;
	round: number;
	topic: string;
	scores: Record<string, number>;
	answers: Array<Answer>;
	failed?: string;
	message: string;
	votes: Record<string, boolean>;
	paused: number;
};
export type AnomiaCard = {
	topic?: string;
	symbols: Array<number>;
	wild: boolean;
};
export type Anomia = {
	startsAt?: number;
	phase: "play" | "duel" | "finished";
	mode: "online" | "table";
	playerOrder: Array<string>;
	language: Languages;
	filters: Array<string>;
	questions: number;
	wildcards: boolean;
	symbolCount: number;
	wildPair?: [number, number];
	pendingWild?: AnomiaCard;
	turn: string;
	active: string;
	drawCount: number;
	chain?: boolean;
	players: Array<{ id: string; top: AnomiaCard | null; won: number }>;
	duel?: [string, string];
	tiebreak?: { drawer?: string; topic?: string; revealed?: boolean };
};
export type AnomiaSettings = {
	mode: "online" | "table";
	playerOrder: Array<string>;
	language: Languages;
	filters: Array<string>;
	questions: number;
	wildcards: boolean;
};
export type AnomiaCommand =
	| ({ type: "anomiaStart" } & AnomiaSettings)
	| { type: "anomiaDraw"; turn: string }
	| { type: "anomiaTie"; turn: string }
	| { type: "anomiaTieDraw"; turn: string }
	| { type: "anomiaResult"; turn: string; winner: string };
