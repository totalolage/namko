import { Platform, ScrollView, View } from "react-native";
import { t } from "../../locale";
import { updateWebApp } from "../../pwa/install";
import { Button } from "../../ui/button";
import { Hero, Page } from "../../ui/layout";
import { Note } from "../../ui/note";
import { Choice } from "../../ui/rows";
import { Brand, Text } from "../../ui/text";
import { LanguageChoice } from "../language/language-choice";
import { api } from "./app-session";
import type { Gate } from "./gate";
import { retrySession, useRequest } from "./hooks";
import { openUrl } from "./open-url";
import { signIn, signOut } from "./provider";

function OtherAccount() {
  const [state, run] = useRequest<void>();
  return (
    <Button
      disabled={state._tag === "pending"}
      label={t("Použít jiný účet", "Використати інший обліковий запис")}
      onPress={() => run(signOut(api))}
      variant="plain"
    />
  );
}

/** A1: sign in with Google. A cancelled or failed sign-in can retry. */
function SignIn() {
  const [state, run] = useRequest<void>();
  return (
    <ScrollView
      className="flex-1 bg-cream"
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", alignItems: "center" }}
    >
      <View className="w-full max-w-120 gap-5 p-7">
        <LanguageChoice />
        <Text variant="heading">{t("Co dnes uvaříme?", "Що сьогодні приготуємо?")}</Text>
        <View className="min-h-22.5 items-center justify-center">
          <Brand large />
        </View>
        <Text>
          {t(
            "Přihlaste se přes Google a otevřete nákupní seznam své domácnosti.",
            "Увійдіть через Google і відкрийте список покупок своєї домівки.",
          )}
        </Text>
        {state._tag === "failed" && (
          <Note
            body={t(
              "Zkontrolujte připojení a zkuste to znovu.",
              "Перевірте з'єднання і спробуйте ще раз.",
            )}
            title={t("Přihlášení se nepodařilo", "Не вдалося увійти")}
            tone="warn"
          />
        )}
        <Choice
          icon="people"
          disabled={state._tag === "pending"}
          title={t("Pokračovat přes Google", "Продовжити через Google")}
          onPress={() => run(signIn(api, openUrl))}
        />
        {Platform.OS === "web" && (
          <Button
            variant="link"
            label={t("Nainstalovat aplikaci", "Встановити застосунок")}
            onPress={() => openUrl("/?install=android")}
          />
        )}
      </View>
    </ScrollView>
  );
}

/** A2: the first request waits for a member. No household data is shown. */
function Waiting() {
  return (
    <Page
      footer={
        <>
          <Button label={t("Zkontrolovat žádost", "Перевірити запит")} onPress={retrySession} />
          <OtherAccount />
        </>
      }
      title={t("Čekáme na schválení", "Очікуємо на схвалення")}
    >
      <Hero symbol="clock" />
      <Text>
        {t(
          "Vaše žádost čeká na schválení členem domácnosti.",
          "Ваш запит очікує на схвалення членом домівки.",
        )}
      </Text>
      <LanguageChoice />
    </Page>
  );
}

/** A3: declined. Signing in again creates no new request. */
function Declined() {
  return (
    <Page footer={<OtherAccount />} title={t("Přístup nebyl schválen", "Доступ не схвалено")}>
      <Hero symbol="people" />
      <Text>
        {t(
          "Další přihlášení žádost neobnoví. Člen domácnosti vás může pozvat e-mailem účtu Google.",
          "Повторний вхід не поновить запит. Член домівки може запросити вас за адресою облікового запису Google.",
        )}
      </Text>
      <LanguageChoice />
    </Page>
  );
}

/** A4: removed. Local data and queued changes for the old membership are gone. */
function Removed() {
  return (
    <Page footer={<OtherAccount />} title={t("Přístup byl odebrán", "Доступ скасовано")}>
      <Hero symbol="people" />
      <Text>
        {t(
          "Data domácnosti jsme z tohoto zařízení odstranili. Neodeslané změny se nepřenesou. Pro návrat potřebujete novou pozvánku.",
          "Ми видалили дані домівки з цього пристрою. Ненадіслані зміни не перенесуться. Щоб повернутися, потрібне нове запрошення.",
        )}
      </Text>
      <LanguageChoice />
    </Page>
  );
}

/** A7: first sync. Unreachable servers offer a retry and never show a stale account. */
function FirstSync({ retry }: { readonly retry: boolean }) {
  return (
    <Page
      footer={
        retry && (
          <>
            <Button label={t("Zkusit znovu", "Спробувати ще раз")} onPress={retrySession} />
            <OtherAccount />
          </>
        )
      }
      title={t("Načítáme domácnost", "Завантажуємо домівку")}
    >
      <Hero symbol="cloud" />
      <Text>
        {retry
          ? t(
              "Pro první načtení potřebujeme připojení. Zkontrolujte internet a zkuste to znovu.",
              "Для першого завантаження потрібне з'єднання. Перевірте інтернет і спробуйте ще раз.",
            )
          : t(
              "Stahujeme seznam, recepty a nákupy vaší domácnosti.",
              "Завантажуємо список, рецепти й покупки вашої домівки.",
            )}
      </Text>
    </Page>
  );
}

/** Incompatible client version: keep local data intact and prompt an update. */
function UpgradeRequired() {
  const [state, run] = useRequest<void>();
  const updating = state._tag === "pending";
  const update = () => {
    if (Platform.OS === "web") run(updateWebApp);
    else retrySession();
  };
  return (
    <Page
      footer={
        <Button
          disabled={updating}
          label={
            updating
              ? t("Stahuji aktualizaci…", "Завантажую оновлення…")
              : t("Aktualizovat", "Оновити")
          }
          onPress={update}
        />
      }
      title={t("Je potřeba aktualizovat", "Потрібно оновити")}
    >
      <Hero symbol="cloud" />
      <Text>
        {t(
          "Tato verze aplikace už není kompatibilní se serverem. Vaše neodeslané změny zůstávají uložené.",
          "Ця версія застосунку більше не сумісна із сервером. Ваші невідправлені зміни збережено.",
        )}
      </Text>
    </Page>
  );
}

/** The access screen for a gate other than `ready`. */
export function Access({ gate }: { readonly gate: Exclude<Gate, { readonly screen: "ready" }> }) {
  switch (gate.screen) {
    case "A1":
      return <SignIn />;
    case "A2":
      return <Waiting />;
    case "A3":
      return <Declined />;
    case "A4":
      return <Removed />;
    case "A7":
      return <FirstSync retry={gate.retry} />;
    case "upgrade":
      return <UpgradeRequired />;
  }
}
