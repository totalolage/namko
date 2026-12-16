import * as Arr from "effect/Array";
import * as Fn from "effect/Function";
import * as Str from "effect/String";

import { type Locale, translate } from "../../../../packages/core/src/locale";

export const brandSurface = "#fff8ea";

export interface PwaAsset {
  readonly source: string;
  readonly output: string;
}

/** Static icon files copied into the exported PWA root. Every extension is served by the app server. */
export const pwaAssets: readonly PwaAsset[] = [
  { source: "../../assets/namko.svg", output: "namko.svg" },
  { source: "assets/favicon.png", output: "favicon.png" },
  { source: "assets/apple-touch-icon.png", output: "apple-touch-icon.png" },
  { source: "assets/icon-192.png", output: "icon-192.png" },
  { source: "assets/icon-512.png", output: "icon-512.png" },
  { source: "assets/icon-maskable-192.png", output: "icon-maskable-192.png" },
  { source: "assets/icon-maskable-512.png", output: "icon-maskable-512.png" },
];

export interface ManifestInput {
  readonly base: string;
  readonly name: string;
  readonly locale?: Locale;
}

export const webManifest = ({ base, name, locale = "cs" }: ManifestInput) => ({
  id: base,
  start_url: base,
  scope: base,
  name,
  short_name: name,
  lang: locale,
  display: "standalone",
  theme_color: brandSurface,
  background_color: brandSurface,
  icons: [
    { src: `${base}icon-192.png`, type: "image/png", sizes: "192x192", purpose: "any" },
    { src: `${base}icon-512.png`, type: "image/png", sizes: "512x512", purpose: "any" },
    {
      src: `${base}icon-maskable-192.png`,
      type: "image/png",
      sizes: "192x192",
      purpose: "maskable",
    },
    {
      src: `${base}icon-maskable-512.png`,
      type: "image/png",
      sizes: "512x512",
      purpose: "maskable",
    },
    { src: `${base}namko.svg`, type: "image/svg+xml", sizes: "any", purpose: "any" },
  ],
});

const expoFaviconTag = /<link\s+rel="icon"\s+href="[^"]*favicon\.ico"\s*\/?>/gu;

export const headLinks = ({ base, name, locale = "cs" }: ManifestInput) =>
  Arr.join(
    [
      `<meta name="theme-color" content="${brandSurface}">`,
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      `<meta name="apple-mobile-web-app-title" content="${name}">`,
      `<link rel="icon" href="${base}namko.svg" type="image/svg+xml">`,
      `<link rel="icon" href="${base}favicon.png" sizes="48x48" type="image/png">`,
      `<link rel="apple-touch-icon" sizes="180x180" href="${base}apple-touch-icon.png">`,
      `<link rel="manifest" href="${base}${locale}.webmanifest">`,
    ],
    "",
  );

const titleTag = /<title>[^<]*<\/title>/u;
const noScript = /<noscript>[^<]*<\/noscript>/u;
const expoViewport = /(<meta name="viewport" content="[^"]*)"/u;

/** Localize the Expo shell before first paint and use server-backed icons. */
export const patchWebShell = (input: ManifestInput) => (html: string) => {
  const locale = input.locale ?? "cs";
  const enable = translate(
    locale,
    "Pro spuštění aplikace povolte JavaScript.",
    "Щоб запустити застосунок, увімкніть JavaScript.",
  );
  return Fn.pipe(
    html,
    Str.replace(expoFaviconTag, ""),
    Str.replace('<html lang="en">', `<html lang="${locale}">`),
    Str.replace(titleTag, `<title>${input.name}</title>`),
    Str.replace(noScript, `<noscript>${enable}</noscript>`),
    Str.replace(expoViewport, '$1, interactive-widget=resizes-content"'),
    Str.replace("</head>", `${headLinks(input)}</head>`),
  );
};
