export const games = [
	{ id: "letter-wheel", title: "傳炸彈", available: true },
	{ id: "word-turn", title: "卡詞對決", available: false },
	{ id: "quick-answer", title: "注音搶答", available: false },
	{ id: "anti-draft", title: "舉一不反三", available: false },
	{ id: "hints-tints", title: "五言六色", available: false },
] as const;
export type Game = (typeof games)[number]["id"];
