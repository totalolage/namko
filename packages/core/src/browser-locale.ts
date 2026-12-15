import { type Locale, savedLocale, translate } from "./locale";

// The shared clients also type-check and run outside the DOM.
declare const document: {
  cookie: string;
  title: string;
  readonly documentElement: { lang: string };
  readonly querySelector: (
    selector: string,
  ) => { setAttribute: (name: string, value: string) => void } | null;
};

function applyLocale(locale: Locale) {
  document.documentElement.lang = locale;
  const manifest = document.querySelector('link[rel="manifest"]');
  if (manifest !== null) {
    document.title = translate(locale, "Ňamko", "Нямко");
    manifest.setAttribute("href", `/app/${locale}.webmanifest`);
    document
      .querySelector('meta[name="apple-mobile-web-app-title"]')
      ?.setAttribute("content", document.title);
  }
}

/** A cached offline shell may predate a language change on another page. */
export function browserLocale(): Locale {
  if (!("document" in globalThis)) return "cs";
  const locale =
    savedLocale(document.cookie) ?? (document.documentElement.lang === "uk" ? "uk" : "cs");
  applyLocale(locale);
  return locale;
}

export function saveBrowserLocale(next: Locale) {
  document.cookie = `namko-locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  applyLocale(next);
}
