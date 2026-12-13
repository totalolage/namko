import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expo } from "../app.json" with { type: "json" };
import { precacheAssets } from "../src/pwa/precache.ts";

const base = `${expo.experiments.baseUrl}/`;
const html = await readFile("dist/index.html", "utf8");
if (!(html.includes(`src="${base}_expo/`) && html.includes("</head>")))
  throw new Error("Missing Expo web shell or unexpected asset base");
const manifest = {
  id: base,
  start_url: base,
  scope: base,
  name: expo.name,
  short_name: expo.name,
  lang: "cs",
  display: "standalone",
  theme_color: "#fff8ea",
  background_color: "#fff8ea",
  icons: [{ src: `${base}namko.svg`, type: "image/svg+xml", sizes: "any" }],
};
await copyFile("../../assets/namko.svg", "dist/namko.svg");
await writeFile("dist/manifest.webmanifest", JSON.stringify(manifest));
await writeFile(
  "dist/index.html",
  html
    .replace('<html lang="en">', '<html lang="cs">')
    .replace("</head>", `<link rel="manifest" href="${base}manifest.webmanifest"></head>`),
);

const output = JSON.parse(await readFile("dist/manifest.webmanifest", "utf8"));
const shell = await readFile("dist/index.html", "utf8");
if (
  output.id !== "/app/" ||
  output.start_url !== "/app/" ||
  output.scope !== "/app/" ||
  output.lang !== "cs"
)
  throw new Error("The generated manifest must launch the Czech PWA within /app/");
if (
  !(
    shell.includes('<html lang="cs">') &&
    shell.includes('rel="manifest" href="/app/manifest.webmanifest"')
  )
)
  throw new Error("Missing Czech document language or PWA manifest link");

// The PWA worker precaches this exact build. Its version is the digest of every
// precached file and the shell, so any change installs as a new, complete build.
const entries = await readdir("dist", { recursive: true, withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => relative("dist", join(entry.parentPath, entry.name)));
const assets = precacheAssets(base)(files);
const digest = createHash("sha256");
const hashed = [...assets.map((url) => decodeURI(url.slice(base.length))), "index.html"];
const contents = await Promise.all(hashed.map((file) => readFile(join("dist", file))));
for (const [index, file] of hashed.entries()) {
  digest.update(file);
  digest.update(contents[index]);
}
const build = { version: digest.digest("hex").slice(0, 16), scope: base, assets };
const bundled = await Bun.build({
  entrypoints: ["src/pwa/sw.ts"],
  target: "browser",
  minify: true,
  define: { NAMKO_BUILD: JSON.stringify(build) },
});
const [worker] = bundled.outputs;
if (!bundled.success || worker === undefined)
  throw new Error(`Service worker build failed: ${bundled.logs.join("\n")}`);
await writeFile("dist/sw.js", await worker.text());

const workerSource = await readFile("dist/sw.js", "utf8");
if (
  !(
    workerSource.includes(build.version) &&
    assets.some((url) => url.includes("/_expo/static/js/web/"))
  )
)
  throw new Error("The service worker must precache the versioned web bundle");
