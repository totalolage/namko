import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expo } from "../app.json" with { type: "json" };
import { android } from "../locales/uk.json" with { type: "json" };
import { patchWebShell, pwaAssets, webManifest } from "../src/pwa/manifest.ts";
import { precacheAssets } from "../src/pwa/precache.ts";

const base = `${expo.experiments.baseUrl}/`;
const html = await readFile("dist/index.html", "utf8");
if (!(html.includes(`src="${base}_expo/`) && html.includes("</head>")))
  throw new Error("Missing Expo web shell or unexpected asset base");

// Expo emits favicon.ico from web.favicon, but the app server only serves SVG/PNG icons.
await rm("dist/favicon.ico", { force: true });
await Promise.all(
  pwaAssets.map(({ source, output: file }) => copyFile(source, join("dist", file))),
);
async function writeLocale(locale, name) {
  const input = { base, name, locale };
  const manifestFile = `dist/${locale}.webmanifest`;
  const shellFile = locale === "cs" ? "dist/index.html" : "dist/uk.html";
  await writeFile(manifestFile, JSON.stringify(webManifest(input)));
  await writeFile(shellFile, patchWebShell(input)(html));
  const output = JSON.parse(await readFile(manifestFile, "utf8"));
  const shell = await readFile(shellFile, "utf8");
  if (
    output.id !== "/app/" ||
    output.start_url !== "/app/" ||
    output.scope !== "/app/" ||
    output.lang !== locale ||
    output.name !== name ||
    !Array.isArray(output.icons) ||
    output.icons.length < 5
  )
    throw new Error("The generated manifest must launch the localized PWA within /app/ with icons");
  if (
    !(
      shell.includes("interactive-widget=resizes-content") &&
      shell.includes(`<html lang="${locale}">`) &&
      shell.includes(`<title>${name}</title>`) &&
      shell.includes(`rel="manifest" href="/app/${locale}.webmanifest"`) &&
      shell.includes('rel="icon" href="/app/namko.svg"') &&
      shell.includes('rel="icon" href="/app/favicon.png"') &&
      shell.includes('rel="apple-touch-icon" sizes="180x180" href="/app/apple-touch-icon.png"') &&
      !shell.includes("favicon.ico")
    )
  )
    throw new Error(
      "Missing keyboard resize directive, localized document language, icon links or PWA manifest link",
    );
}
await Promise.all([writeLocale("cs", expo.name), writeLocale("uk", android.app_name)]);
// Keep the original negotiated URL available for previously installed PWAs.
await copyFile("dist/cs.webmanifest", "dist/manifest.webmanifest");

// The PWA worker precaches this exact build. Its version is the digest of every
// precached file and the shell, so any change installs as a new, complete build.
const entries = await readdir("dist", { recursive: true, withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => relative("dist", join(entry.parentPath, entry.name)));
const assets = precacheAssets(base)(files);
for (const { output: file } of pwaAssets) {
  if (!assets.includes(`${base}${file}`))
    throw new Error(`Missing PWA icon in precache list: ${file}`);
}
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
