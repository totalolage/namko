import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { t } from "../../locale";
import type { Directory, Member } from "../household/api";

export interface AccountIdentity {
  /** Empty while the account is unknown. */
  readonly initial: string;
  readonly name: string;
  readonly detail: string;
}

const unknownAccount = (): AccountIdentity => ({
  initial: "",
  name: t("Účet Google", "Обліковий запис Google"),
  detail: t("Podrobnosti po připojení", "Подробиці після підключення"),
});

function known({ name, email }: Member): AccountIdentity {
  const named = Str.trim(name);
  const shown = named === "" ? email : named;
  return {
    initial: Str.toUpperCase(Str.slice(0, 1)(shown)),
    name: shown,
    detail: named === "" ? "" : email,
  };
}

/** Who is signed in. Offline or before a directory loads, only that it is a Google account. */
export const accountIdentity = (input: {
  readonly directory: Directory | undefined;
  readonly offline: boolean;
}): AccountIdentity =>
  input.offline
    ? unknownAccount()
    : Arr.findFirst(
        input.directory?.members ?? [],
        (m) => m.membership === input.directory?.me,
      ).pipe(Option.match({ onNone: unknownAccount, onSome: known }));

/** The installed app's version. The web build updates itself, so it shows none. */
export const installedVersion = (input: {
  readonly platform: string;
  readonly version: string | undefined;
}): string | undefined => (input.platform === "android" ? (input.version ?? "0.1.0") : undefined);
