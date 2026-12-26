import { networkInterfaces } from "node:os";
import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	optimizeDeps: { exclude: ["qrcode-generator"] },
	plugins: [
		cloudflare(),
		{
			name: "local-invite-address",
			apply: "serve",
			configureServer(server) {
				server.middlewares.use("/__invite-host", (req, res) => {
					if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? "")) {
						res.statusCode = 404;
						res.end();
						return;
					}
					const networks = networkInterfaces();
					const addresses = [...(networks.en0 ?? []), ...Object.values(networks).flat()];
					const lan = addresses.find(
						(ip) =>
							ip &&
							!ip.internal &&
							ip.family === "IPv4" &&
							/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip.address),
					);
					res.setHeader("Cache-Control", "no-store");
					res.end(lan?.address ?? "");
				});
			},
		},
	],
	fmt: { useTabs: true },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
		options: { typeAware: true, typeCheck: true },
		overrides: [
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				// cf only reads the entrypoint's path and doesn't load the module.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
		],
	},
});
