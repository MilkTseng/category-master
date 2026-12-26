import topics from "../topics.json";
import { filters, languageSets } from "../protocol";
import type { Languages, Settings } from "../protocol";

export function topicPool(game: number) {
	return ({ language, filters: selected }: Pick<Settings, "language" | "filters">) => {
		const fields = languageSets[language];
		const choices = new Set<string>();
		for (const topic of topics) {
			if (
				!topic.games.includes(game) ||
				!selected.includes(topic.category + (topic.breadth?.replace(/^[123]\s*/, "") || "未分類"))
			) {
				continue;
			}
			if (language.includes("en") && (topic.language !== "中英皆可" || !topic.en)) {
				continue;
			}
			choices.add(fields.map((field) => topic[field]).join("\n"));
		}
		return [...choices];
	};
}
export function countsFor(pool: ReturnType<typeof topicPool>) {
	function counts(language: Languages) {
		return Object.fromEntries(
			filters.map((key) => [key, pool({ language, filters: [key] }).length]),
		);
	}
	return {
		zh: counts("zh"),
		cn: counts("cn"),
		en: counts("en"),
		"zh-cn": counts("zh-cn"),
		"zh-en": counts("zh-en"),
		"cn-en": counts("cn-en"),
		"zh-cn-en": counts("zh-cn-en"),
	} satisfies Record<Languages, Record<string, number>>;
}
