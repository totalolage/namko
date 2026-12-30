import { afterAll, describe, expect, mock, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { smartLaunchTarget } from "../../../packages/core/src/home";
import type { ClientState, Members } from "../src/household";
import { type Availability, judge } from "../src/install/release";
import { load } from "./etsx";
import { by, op, ready, yesterday } from "./fixtures";

// Text resolves when rendered, so swapping the locale module switches every screen to Ukrainian.
// Bun shares modules between test files: restore Czech afterwards.
const czech = { ...(await import("../src/locale")) };
mock.module("../src/locale", () => ({
  ...czech,
  locale: "uk",
  t: (_cs: string, uk: string) => uk,
}));
afterAll(() => {
  mock.module("../src/locale", () => czech);
});

const { components } = await load();
const install = await import("../src/install/Install.etsx");
const { Msg } = await import("../src/app/messages");
const { Perform } = await import("../src/app/perform");
const { ChooseLanguage } = await import("../src/ui/language");
const { amountText, plural, rowDetail, projection } = await import("../src/present");
const { obtainium } = await import("../src/install/obtainium");
const { DismissBackdrop, RevealNext, RevealOption } = await import("../src/ui/reveal.etsx");

const { units } = projection([]);
const cancelsJana = /Невикористані запрошення буде скасовано: jana@example.com\./;
const importedName = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ name: Schema.String })),
);

const run = (effect: Effect.Effect<void, never, Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.runPromise);
const button = (name: string) => HtmlLocator.role("button", { name });
const textbox = (name: string) => HtmlLocator.role("textbox", { name });
const heading = (name: string) => HtmlLocator.role("heading", { name });
const dialog = (name: string) => HtmlLocator.role("dialog", { name });
const language = (name: string) =>
  Locator.inside(HtmlLocator.role("group", { name: "Мова" }), button(name));

const open = (state: ClientState) =>
  Effect.map(HtmlScene.make(components.App, {}), (s) => {
    s.subscription("client", Msg.ChangedClient({ state }));
    if (
      state.status === "ready" &&
      smartLaunchTarget({
        projection: projection(state.operations),
        membership: state.membership,
      }) === "home"
    ) {
      if (!state.offline) {
        s.expectHas(Perform);
        s.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
      }
      s.click(button("Покупки"));
    }
    return s;
  });

const milk = op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1.5 });

describe("Ukrainian text and numbers", () => {
  test("amounts keep Ukrainian decimal commas and user-typed units", () => {
    expect(amountText(units)({ amount: 1.5, unit: "kg" })).toBe("1,5 kg");
    expect(amountText(units)({ amount: 1234.5, unit: "" })).toBe("1\u00a0234,5");
  });

  test("a single usual size reads in Ukrainian", () => {
    const operations = [
      ...yesterday([
        op({ kind: "add", item: "milk", name: "Mléko", unit: "l", amount: 1 }),
        op({ kind: "buy", item: "milk", unit: "l", amount: 12, purchase: "a", label: "12-pack" }),
      ]),

      by({ membership: "me", trip: 1 })({
        kind: "add",
        item: "milk",
        name: "Mléko",
        unit: "l",
        amount: 1,
      }),
    ];
    const shop = projection(operations);
    const [row] = shop.rows;
    expect(row === undefined ? "" : rowDetail(shop.units)(row)).toBe(
      "1 l залишилося · 12-pack · 12 l зазвичай",
    );
  });

  test("counts take the Ukrainian plural form", () => {
    const forms = {
      cs: { other: "#" },
      uk: { one: "# учасник", few: "# учасники", other: "# учасників" },
    };
    expect(plural({ ...forms, count: 1 })).toBe("1 учасник");
    expect(plural({ ...forms, count: 3 })).toBe("3 учасники");
    expect(plural({ ...forms, count: 5 })).toBe("5 учасників");
    expect(plural({ ...forms, count: 21 })).toBe("21 учасник");
  });
});

describe("Ukrainian access and household", () => {
  test("signed-out devices read Ukrainian and can return to Czech", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open({ ...ready([]), status: "login", membership: "" });
          s.expect(heading("Спільні покупки для всієї домівки")).toExist();
          s.expect(
            HtmlLocator.role("link", { name: "Установити застосунок для Android" }),
          ).toExist();
          s.expect(language("Українська")).toHaveAttribute("aria-pressed", "true");
          s.expect(language("Čeština")).toHaveAttribute("aria-pressed", "false");
          s.expect(language("Čeština")).toHaveAttribute("lang", "cs");
          s.click(language("Čeština"));
          s.expectHas(ChooseLanguage);
          expect(s.pending.at(-1)?.command.args).toEqual({ language: "cs" });
          s.resolve(ChooseLanguage, undefined);
          s.click(button("Продовжити через Google"));
          s.expectHas(Perform);
          s.resolve(Perform, Msg.SucceededAction({ action: "SignIn" }));
        }),
      ),
    ).resolves.toBeUndefined());

  test("the household explains refusals and removals in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const members: Members = {
            me: "me",
            members: [
              {
                membership: "me",
                email: "filip@example.com",
                name: "Filip",
                parent: null,
                root: true,
                removable: false,
              },
              {
                membership: "olena",
                email: "olena@example.com",
                name: "Olena",
                parent: "me",
                root: false,
                removable: true,
              },
            ],
            requests: [],
            invitations: [{ email: "jana@example.com", inviter: "olena" }],
          };
          const s = yield* open(ready([]));
          s.click(button("Домівка"));
          s.expectHas(Perform);
          s.resolve(Perform, Msg.LoadedMembers({ members }));
          s.expect(Locator.text("Засновник")).toExist();
          s.resolve(
            Perform,
            Msg.FailedAction({ action: "LoadAiSettings", reason: "offline", detail: "offline" }),
          );
          s.click(button("Обліковий запис і пристрій")).expectMount(DismissBackdrop({}));
          s.expect(HtmlLocator.role("radio", { name: "Українська" })).toBeChecked();
          s.click(button("Закрити"));
          s.click(button("Запросити учасника"));
          const email = textbox("Електронна пошта облікового запису Google");
          s.type(email, "not-an-email").click(button("Надати доступ"));
          s.expect(HtmlLocator.role("alert")).toHaveText(
            "Введіть дійсну адресу електронної пошти Google.",
          );
          s.click(Locator.inside(dialog("Запросити учасника"), button("Скасувати")));
          s.click(button("Вилучити Olena"));
          s.expect(dialog("Вилучити Olena")).toHaveText(cancelsJana);
          s.click(Locator.inside(dialog("Вилучити Olena"), button("Скасувати")));
          s.expect(dialog("Вилучити Olena")).toBeAbsent();
          s.click(button("Автоматичні покупки"));
          s.expect(textbox("Коли ще є товари у списку")).toHaveValue("60");
          s.expect(button("Зберегти час")).toBeDisabled();
          s.click(button("AI-ілюстрації та переклади"));
          s.click(button("Спробувати ще раз"));
          s.resolve(
            Perform,
            Msg.LoadedAiSettings({
              settings: {
                month: "2026-12",
                spentMicrousd: 100000,
                settings: {
                  enabled: true,
                  geminiFallback: false,
                  monthlyCapMicrousd: 5000000,
                  locales: ["cs", "uk"],
                },
              },
            }),
          );
          s.expect(HtmlLocator.role("switch", { name: "Автоматичне створення" })).toBeChecked();
          s.expect(button("Зберегти ліміт")).toBeDisabled();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("Ukrainian shopping", () => {
  test("the list, validation and trip status read in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.expect(heading("Покупки")).toExist();
          s.expect(Locator.text("Куплено 0 з 1")).toExist();
          s.expect(HtmlLocator.role("checkbox", { name: "Купити Mléko" })).toExist();
          s.expect(Locator.text("1,5 l")).toExist();
          s.type(HtmlLocator.role("combobox", { name: "Товар" }), "Йогурт").type(
            textbox("Кількість"),
            "два",
          );
          s.click(button("Додати товар"));
          s.expect(HtmlLocator.role("alert")).toHaveText("Кількість має бути невід’ємним числом.");
          s.expect(HtmlLocator.role("combobox", { name: "Товар" })).toHaveValue("Йогурт");
        }),
      ),
    ).resolves.toBeUndefined());

  test("the ingredient lookup works in Ukrainian without a new-ingredient modal", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(ready([milk]));
          s.expectMount(RevealNext({ key: "milk/l/1/0" }));
          s.click(button("Книга рецептів")).click(button("+ Новий рецепт"));
          const ingredient = HtmlLocator.role("combobox", { name: "Інгредієнт" });
          s.focus(ingredient);
          s.expectMount(RevealOption({ key: "ingredient-0-options" }));
          s.expect(HtmlLocator.role("listbox", { name: "Товари домівки" })).toExist();
          s.type(ingredient, "Кріп");
          s.expect(HtmlLocator.role("listbox", { name: "Товари домівки" })).toBeAbsent();
          s.expect(dialog("Новий інгредієнт")).toBeAbsent();
          s.expect(ingredient).toHaveValue("Кріп");
          s.click(button("+ Ще інгредієнт"));
          const second = Locator.attr("id", "ingredient-1-input");
          s.type(second, "кр");
          s.expectMount(RevealOption({ key: "ingredient-1-options" }));
          s.expect(HtmlLocator.role("option", { name: "Кріп Новий" })).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("recipe units, stock and linking read in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const dish = op({
            kind: "recipe",
            recipe: "r1",
            base: "",
            name: "Борщ",
            ingredients: [
              { item: "beet", name: "Буряк", unit: "kg", amount: 1 },
              { item: "salt", name: "Сіль", unit: "", amount: null, toTaste: true },
            ],
          });
          const s = yield* open(ready([dish]));
          s.click(button("Книга рецептів")).click(button("+ Новий рецепт"));
          const unit = HtmlLocator.role("combobox", { name: "Одиниця" });
          s.type(unit, "щіпка");
          s.expectMount(RevealOption({ key: "unit-0-options" }));
          s.click(HtmlLocator.role("option", { name: "+ Додати «щіпка»" }));
          s.expect(Locator.text("Нова одиниця, збережеться з рецептом.")).toExist();
          s.click(HtmlLocator.role("checkbox", { name: "За смаком" }));
          s.expect(unit).toBeAbsent();
          s.click(button("Скасувати"))
            .click(button("Вибрати Борщ"))
            .click(button("Перевірка на кухні"));
          s.expect(dialog("Чого бракує вдома?")).toExist();
          s.expect(button("Сіль За смаком")).toExist();
          s.click(button("Буряк · 1 kg"));
          const stock = HtmlLocator.role("slider", { name: "Є вдома" });
          s.type(stock, "0.4").expect(Locator.text("0,6 kg")).toExist();
          s.type(stock, "1").expect(Locator.text("Маємо достатньо")).toExist();
          s.click(button("Скасувати")).click(button("Домівка"));
          s.expectHas(Perform);
          s.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
          s.resolve(Perform, Msg.SucceededAction({ action: "LoadAiSettings" }));
          s.click(button("Одиниці та перерахунки"));
          s.click(button("Пов’язати одиниці"));
          s.expect(Locator.text("Виберіть дві одиниці.")).toExist();
          s.click(button("Назад"));
          s.expect(heading("Одиниці домівки")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("recipe image adjustment and regeneration copy reads in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const sha = Str.repeat(64)("a");
          const dish = op({
            kind: "recipe",
            recipe: "r1",
            base: "",
            name: "Борщ",
            photo: "old-photo",
            ingredients: [{ item: "beet", name: "Буряк", unit: "kg", amount: 1 }],
          });
          const s = yield* open(ready([dish]));
          s.subscription(
            "enrichment",
            Msg.ChangedEnrichment({
              manifest: {
                revision: 2,
                locales: ["cs", "uk"],
                entities: {
                  "recipe:r1": {
                    conceptId: "c-r1",
                    source: "auto",
                    status: "ready",
                    sharedCount: 1,
                  },
                },
                concepts: {
                  "c-r1": {
                    id: "c-r1",
                    kind: "recipe",
                    slug: "borscht",
                    variants: {
                      hero: { sha256: sha, contentType: "image/webp", width: 1200, height: 800 },
                    },
                  },
                },
                translations: {},
              },
              blobs: { [sha]: "blob:borscht" },
            }),
          );
          s.click(button("Книга рецептів")).click(button("Борщ")).click(button("Змінити"));
          const editor = dialog("Змінити рецепт");
          s.click(Locator.inside(editor, button("Змінити зображення")));
          const imageDialog = dialog("Зображення рецепта");
          s.expect(
            Locator.inside(imageDialog, HtmlLocator.role("radio", { name: "Змінити зображення" })),
          ).toBeChecked();
          s.expect(
            Locator.inside(
              imageDialog,
              HtmlLocator.role("radio", { name: "Перегенерувати зображення" }),
            ),
          ).toBeChecked(false);
          s.expect(Locator.inside(imageDialog, textbox("Побажання (необов’язково)"))).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("conflict choices show Ukrainian labels but record the stored choice", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* open(
            ready([
              milk,
              op({ kind: "buy", item: "milk", unit: "l", amount: 1, purchase: "a" }),
              by({ membership: "olena", trip: 0 })({
                kind: "buy",
                item: "milk",
                unit: "l",
                amount: 1,
                purchase: "b",
              }),
            ]),
          );
          s.expectMount(RevealNext({ key: "done" }));
          s.expect(Locator.text("Ви купили те саме?")).toExist();
          s.click(button("Одна покупка"));
          s.expectHas(Perform);
          expect(s.pending.at(-1)?.command.args).toMatchObject({
            action: { _tag: "Record", intent: { kind: "resolve", choice: "Jeden nákup" } },
          });
          s.resolve(Perform, Msg.SucceededAction({ action: "Record" }));
        }),
      ),
    ).resolves.toBeUndefined());

  test("the Home dashboard reads onboarding, recommendations and navigation in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const empty = yield* HtmlScene.make(components.App, {});
          empty.subscription("client", Msg.ChangedClient({ state: ready([]) }));
          empty.expectHas(Perform);
          empty.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
          empty.expect(heading("З чого почати?")).toExist();
          empty.expect(button("+ Новий рецепт")).toExist();

          const borscht = op({
            kind: "recipe",
            recipe: "r1",
            base: "",
            name: "Борщ",
            ingredients: [{ item: "butter", name: "Масло", unit: "g", amount: 50 }],
          });
          const active = yield* HtmlScene.make(components.App, {});
          active.subscription(
            "client",
            Msg.ChangedClient({
              state: ready([
                milk,
                borscht,
                op({ kind: "add", item: "butter", name: "Масло", unit: "g", amount: 50 }),
              ]),
            }),
          );
          active.expectHas(Perform);
          active.resolve(Perform, Msg.SucceededAction({ action: "LoadMembers" }));
          active.expect(heading("Час за покупками")).toExist();
          active.expect(button("Книга рецептів")).toExist();
          active.expect(button("Комора")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());
});

describe("Ukrainian install page", () => {
  const origin = "https://namko.example";
  const available: Availability = judge({
    origin,
    status: 200,
    body: {
      version: "1.4.0",
      apkUrl: `${origin}/api/mobile/releases/1.4.0/apk`,
      apkSha256: Str.repeat(64)("a"),
      sizeBytes: 23_456_789,
    },
  });

  test("offers the APK and Obtainium setup in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(install.components.Install, {});
          s.expect(heading("Нямко для Android")).toExist();
          s.expect(Locator.text("Перевіряю найновішу версію…")).toExist();
          s.resolve(
            install.CheckRelease,
            install.InstallMessage.CheckedRelease({ availability: available }),
          );
          s.expect(HtmlLocator.role("link", { name: "Завантажити APK" })).toExist();
          s.expect(Locator.text("23,5 МБ")).toExist();
          s.expect(HtmlLocator.role("link", { name: "Додати до Obtainium" })).toExist();
          s.expect(Locator.text("URL-адреса джерела застосунку:")).toExist();
          s.expect(language("Українська")).toHaveAttribute("aria-pressed", "true");
          s.click(language("Čeština"));
          s.expectHas(ChooseLanguage);
          s.resolve(ChooseLanguage, undefined);
        }),
      ),
    ).resolves.toBeUndefined());

  test("an unpublished release keeps the web app in Ukrainian", () =>
    expect(
      run(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(install.components.Install, {});
          s.resolve(
            install.CheckRelease,
            install.InstallMessage.CheckedRelease({
              availability: { _tag: "Unavailable", reason: "none" },
            }),
          );
          s.expect(
            Locator.text("Застосунок для Android на цьому сервері ще не випущено."),
          ).toExist();
          s.expect(HtmlLocator.role("link", { name: "Продовжити у вебверсії" })).toExist();
          s.click(button("Спробувати ще раз"));
          s.expect(button("Перевіряю…")).toBeDisabled();
          s.resolve(
            install.CheckRelease,
            install.InstallMessage.CheckedRelease({
              availability: { _tag: "Unavailable", reason: "unreachable" },
            }),
          );
          s.expect(Locator.text("Перевірте з’єднання")).toExist();
        }),
      ),
    ).resolves.toBeUndefined());

  test("Obtainium imports the app under its Ukrainian name", () => {
    const setup = Option.getOrThrow(obtainium(`${origin}/api/mobile/releases/latest`));
    const json = decodeURIComponent(Str.slice("obtainium://app/".length)(setup.link));
    expect(Option.map(importedName(json), (app) => app.name)).toEqual(Option.some("Нямко"));
  });
});
