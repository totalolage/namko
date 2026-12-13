import { copyFile, readFile, writeFile } from "node:fs/promises";
import { expo } from "../app.json" with { type: "json" };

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
  icons: [{ src: base + "namko.svg", type: "image/svg+xml", sizes: "any" }],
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
