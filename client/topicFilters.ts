import { categories, breadths } from "../src/protocol";
export function createTopicFilters(
	container: HTMLElement,
	filterCategories: Array<string> = categories,
	selectAll = false,
) {
	return filterCategories.flatMap((category) => {
		const group = document.createElement("fieldset");
		const legend = document.createElement("legend");
		legend.textContent = category;
		group.append(legend);
		container.append(group);
		return breadths.map((breadth) => {
			const label = document.createElement("label");
			const box = document.createElement("input");
			box.type = "checkbox";
			box.value = category + breadth;
			box.checked =
				selectAll || (category === "一般主題" && (breadth === "廣泛" || breadth === "中等"));
			label.append(box, breadth);
			group.append(label);
			return { label, box, breadth };
		});
	});
}
