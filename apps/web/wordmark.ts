import type { Locale } from "../../packages/core/src/locale";
import { wordmark } from "../../packages/core/src/wordmark";

/** The brand wordmark as a standalone SVG document. */
const wordmarkSvg = (locale: Locale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${wordmark.viewBox}"><path fill="#f47a0b" fill-rule="evenodd" d="${wordmark[locale].orange}"/><path fill="#14573b" d="${wordmark[locale].leaf}"/></svg>`;

/** An image source that needs no request, so the brand shows with the first paint. */
export const wordmarkSource = (locale: Locale) =>
  `data:image/svg+xml,${encodeURIComponent(wordmarkSvg(locale))}`;
