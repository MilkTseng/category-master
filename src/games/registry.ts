export const topicGameIds = {
	"letter-wheel": 1,
	"quick-answer": 2,
	"word-turn": 3,
	"anti-draft": 4,
	"hints-tints": 5,
} as const satisfies Record<Game, number>;

export const games = [
	{ id: "letter-wheel", title: "傳炸彈", available: true },
	{ id: "word-turn", title: "卡詞對決", available: false },
	{ id: "quick-answer", title: "注音搶答", available: false },
	{ id: "anti-draft", title: "舉一不反三", available: false },
	{ id: "hints-tints", title: "五言六色", available: false },
] as const;
export type Game = (typeof games)[number]["id"];
