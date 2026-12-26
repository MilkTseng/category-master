import { isLanguage } from "../src/protocol";
import type { Languages } from "../src/protocol";

export function languagePicker(container: HTMLElement) {
	const boxes = Object.entries({ zh: "繁體中文", cn: "简体中文", en: "English" }).map(
		([code, name]) => {
			const label = document.createElement("label");
			const box = document.createElement("input");
			box.type = "checkbox";
			box.value = code;
			box.checked = code === "zh";
			box.oninput = () => {
				if (!boxes.some((b) => b.checked)) {
					box.checked = true;
				}
			};
			label.append(box, name);
			container.append(label);
			return box;
		},
	);
	return {
		get value(): Languages {
			const key = boxes
				.filter((b) => b.checked)
				.map((b) => b.value)
				.join("-");
			if (!isLanguage(key)) {
				throw new Error("請選擇題目語言");
			}
			return key;
		},
		set value(key: string) {
			for (const b of boxes) {
				b.checked = key.split("-").includes(b.value);
			}
		},
		summary() {
			return boxes
				.filter((b) => b.checked)
				.map((b) => b.parentElement?.textContent)
				.join("、");
		},
	};
}

export function renderTopic(element: HTMLElement, text: string, language?: Languages) {
	const lines = text.split("\n");
	if (lines.length === 1) {
		element.textContent = text;
		return;
	}
	element.replaceChildren(
		...lines.map((value, i) => {
			const line = document.createElement("span");
			line.className = "topic-line";
			if (i === lines.length - 1 && language?.endsWith("-en")) {
				line.classList.add("topic-english");
				line.lang = "en";
			}
			line.textContent = value;
			return line;
		}),
	);
}

// Size only the English line. Very long translations can wrap at the minimum size.
export function fitEnglish(root: HTMLElement) {
	for (const line of root.querySelectorAll<HTMLElement>(".topic-english")) {
		line.style.removeProperty("--english-size");
		if (!line.clientWidth) {
			continue;
		}
		line.style.whiteSpace = "nowrap";
		const ratio = line.clientWidth / line.scrollWidth;
		line.style.removeProperty("white-space");
		if (ratio < 1) {
			line.style.setProperty("--english-size", Math.max(0.68, ratio * 0.99) + "em");
		}
	}
}
