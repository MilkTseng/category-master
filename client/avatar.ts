import { avatars } from "../src/protocol";

export function avatar(index = 0) {
	const [face, color, label] = avatars[index] ?? avatars[0];
	const element = document.createElement("b");
	element.className = "avatar";
	element.setAttribute("role", "img");
	if (face === "title-smile" || face === "title-wink") {
		const ns = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(ns, "svg");
		svg.setAttribute("viewBox", "5 20 85 43");
		const use = document.createElementNS(ns, "use");
		use.setAttribute("href", "#" + face);
		svg.append(use);
		element.append(svg);
	} else {
		element.textContent = face;
	}
	element.style.backgroundColor = "var(--" + color + ")";
	element.setAttribute("aria-label", label);
	return element;
}
