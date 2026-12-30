import Constants from "expo-constants";
import { Platform, useWindowDimensions } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Divider, Group, IdentityCard, InfoRow } from "../../ui/cards";
import { hasRail } from "../../ui/navigation";
import { Note } from "../../ui/note";
import { Popover } from "../../ui/popover";
import { Sheet } from "../../ui/sheet";
import type { Directory } from "../household/api";
import { LanguageChoice } from "../language/language-choice";
import { accountIdentity, installedVersion } from "./account";
import { api } from "./app-session";
import { useRequest } from "./hooks";
import { confirmSignOut } from "./provider";

const version = installedVersion({
  platform: Platform.OS,
  version: Constants.expoConfig?.version,
});

function SignOut() {
  const [state, run] = useRequest<void>();
  return (
    <>
      <Button
        disabled={state._tag === "pending"}
        icon="logout"
        label={t("Odhlásit se", "Вийти")}
        onPress={() => run(confirmSignOut(api))}
        variant="danger"
      />
      {state._tag === "failed" && (
        <Note
          body={t(
            "Zkontrolujte připojení a zkuste to znovu.",
            "Перевірте з’єднання і спробуйте ще раз.",
          )}
          title={t("Odhlášení se nepodařilo", "Не вдалося вийти")}
          tone="warn"
        />
      )}
    </>
  );
}

function AccountContent({
  directory,
  offline,
}: {
  readonly directory: Directory | undefined;
  readonly offline: boolean;
}) {
  return (
    <>
      <IdentityCard {...accountIdentity({ directory, offline })} />
      <Group label="Jazyk · Мова">
        <LanguageChoice />
      </Group>
      {version !== undefined && (
        <InfoRow icon="phone" label={t("Verze aplikace", "Версія застосунку")} value={version} />
      )}
      <Divider />
      <SignOut />
    </>
  );
}

/** What belongs to this person and device rather than the household. */
export function AccountMenu({
  directory,
  offline,
  top,
  onClose,
}: {
  readonly directory: Directory | undefined;
  readonly offline: boolean;
  /** Where the card starts on a wide window, below the header button. */
  readonly top: number;
  readonly onClose: () => void;
}) {
  const rail = hasRail(useWindowDimensions().width);
  const title = t("Účet a zařízení", "Обліковий запис і пристрій");
  const content = <AccountContent directory={directory} offline={offline} />;
  return rail ? (
    <Popover label={title} onClose={onClose} top={top}>
      {content}
    </Popover>
  ) : (
    <Sheet closable onClose={onClose} title={title}>
      {content}
    </Sheet>
  );
}
