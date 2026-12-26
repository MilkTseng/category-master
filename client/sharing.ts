export async function showRoomCode(code: string) {
	const image = document.querySelector<HTMLImageElement>("#roomQR");
	const link = document.querySelector<HTMLAnchorElement>("#joinUrl");
	const hint = document.querySelector<HTMLElement>("#shareHint");
	if (!image || !link || !hint) {
		return;
	}
	image.hidden = link.hidden = true;
	hint.textContent = "正在產生 QR code…";
	const url = new URL("/", location.href);
	url.searchParams.set("room", code);
	if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
		try {
			const address = await (await fetch("/__invite-host")).text();
			if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) {
				throw new Error("No LAN address");
			}
			url.hostname = address;
		} catch {
			hint.textContent = "找不到區網網址，請使用電腦的 Wi-Fi 網址開啟遊戲再分享。";
			return;
		}
	}
	link.href = link.textContent = url.href;
	link.hidden = false;
	try {
		const { default: qrcode } = await import("qrcode-generator");
		const qr = qrcode(0, "M");
		qr.addData(url.href);
		qr.make();
		image.src = qr.createDataURL(8, 32);
		image.hidden = false;
	} catch {
		hint.textContent = "QR Code 暫時無法載入，請複製上方連結分享。";
		return;
	}
	hint.textContent =
		location.protocol === "http:"
			? "請連同一個 Wi-Fi，再掃碼加入房間。"
			: "掃描 QR code 即可帶入房號。";
}
