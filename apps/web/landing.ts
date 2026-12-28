import * as Str from "effect/String";
import type { Connect, Plugin } from "vite";
import { type Locale, requestLocale, translate } from "../../packages/core/src/locale";
import { wordmarkSource } from "./wordmark";

const copy = new Map<string, readonly [string, string]>([
  [
    "title",
    [
      "Ňamko – společný nákupní seznam a plánování jídel",
      "Нямко – спільний список покупок і планування меню",
    ],
  ],
  [
    "summary",
    [
      "Naplánujte jídla, zkontrolujte zásoby a nakupujte společně z jednoho seznamu. Ňamko funguje v prohlížeči i na Androidu.",
      "Плануйте меню, перевіряйте запаси й купуйте разом за спільним списком. Нямко працює у браузері та на Android.",
    ],
  ],
  ["support", ["Stojíme při Ukrajině", "Ми з Україною"]],
  ["how", ["Jak to funguje", "Як це працює"]],
  ["heading", ["Jeden nákup pro celou domácnost.", "Один список для всієї родини."]],
  [
    "pitch",
    [
      "Vyberte, co budete vařit. Ňamko sečte suroviny a&nbsp;na společný seznam přidáte jen to, co doma chybí.",
      "Виберіть, що готуватимете. Нямко підрахує інгредієнти, а ви додасте до спільного списку лише те, чого бракує вдома.",
    ],
  ],
  ["open", ["Otevřít aplikaci", "Відкрити застосунок"]],
  ["download", ["Stáhnout pro Android", "Завантажити для Android"]],
  ["list", ["Na nákup", "До магазину"]],
  ["oranges", ["Pomeranče", "Апельсини"]],
  ["grams", ["1 kg", "1 кг"]],
  ["cheese", ["Mozzarella", "Моцарела"]],
  ["pieces", ["2 ks", "2 шт."]],
  ["basil", ["Bazalka", "Базилік"]],
  ["bunch", ["1 svazek", "1 пучок"]],
  ["bread", ["Bageta", "Багет"]],
  ["piece", ["1 ks", "1 шт."]],
  ["plan", ["Naplánujte jídla", "Плануйте меню"]],
  [
    "planText",
    [
      "Vyberte z vlastních receptů a upravte porce. Ňamko spočítá, kolik čeho potřebujete.",
      "Виберіть власні рецепти й змініть кількість порцій. Нямко підрахує, скільки чого знадобиться.",
    ],
  ],
  ["check", ["Mrkněte do spíže", "Перевіряйте запаси"]],
  [
    "checkText",
    [
      "Označte, co chybí. Podle minulých nákupů vám Ňamko připomene i to, co dochází.",
      "Позначте, чого бракує. На основі попередніх покупок Нямко нагадає, що скоро закінчиться.",
    ],
  ],
  ["shop", ["Nakupujte spolu", "Купуйте разом"]],
  [
    "shopText",
    [
      "Každý odškrtává na svém telefonu. Příště se seznam seřadí podle vaší cesty obchodem.",
      "Кожен відмічає покупки на своєму телефоні. Наступного разу список буде впорядковано за вашим маршрутом у магазині.",
    ],
  ],
  ["brand", ["Ňamko", "Нямко"]],
  ["wordmark", [wordmarkSource("cs"), wordmarkSource("uk")]],
  ["switchTo", ["Українська", "Čeština"]],
]);
const token = /\{\{(\w+)\}\}/u;

export const renderLanding = (locale: Locale) => (template: string) => {
  const alternate = locale === "uk" ? "cs" : "uk";
  let html = Str.replace('<html lang="cs">', `<html lang="${locale}">`)(template);
  html = Str.replace('lang="uk" id="language"', `lang="${alternate}" id="language"`)(html);
  for (const [key, pair] of copy) {
    html = Str.replaceAll(`{{${key}}}`, translate(locale, ...pair))(html);
  }
  if (token.test(html)) throw new Error("Missing landing translation");
  return html;
};

const serveLanguage: Connect.NextHandleFunction = (request, response, next) => {
  if (request.url === "/" || Str.startsWith("/?")(request.url ?? "")) {
    const locale = requestLocale({
      cookie: request.headers.cookie ?? "",
      languages: request.headers["accept-language"] ?? "",
    });
    response.setHeader("Content-Language", locale);
    response.setHeader("Vary", "Accept-Language, Cookie");
    request.originalUrl = `/?locale=${locale}`;
  }
  next();
};

/** Both documents use the same Vite-resolved styles, illustration and entry point. */
export const landing: Plugin = {
  name: "namko-landing",
  enforce: "post",
  configureServer(server) {
    server.middlewares.use(serveLanguage);
  },
  transformIndexHtml(html, context) {
    if (context.server !== undefined)
      return renderLanding(context.originalUrl === "/?locale=uk" ? "uk" : "cs")(html);
    return html;
  },
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const index = bundle["index.html"];
      if (index?.type !== "asset" || index.source instanceof Uint8Array)
        throw new Error("Missing landing template");
      this.emitFile({
        type: "asset",
        fileName: "uk.html",
        source: renderLanding("uk")(index.source),
      });
      index.source = renderLanding("cs")(index.source);
    },
  },
};
