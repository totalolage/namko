import * as Effect from "effect/Effect";
import { t } from "../../locale";
import { signOutAndroid } from "./android-handoff";
import type { ApiConfig } from "./api";
import * as Browser from "./auth";
import type { ClientPort } from "./host";

interface Consent<E, R> {
  readonly host: Pick<
    ClientPort<E, R>,
    "wake" | "pendingCount" | "beginSignOut" | "cancelSignOut" | "finishSignOut"
  >;
  readonly config: ApiConfig;
  readonly android: boolean;
  readonly confirm: (message: string) => Effect.Effect<boolean>;
}

function warning(pending: number, android: boolean) {
  const token = android
    ? t(
        "Aplikace hned odstraní přihlašovací token z telefonu i bez internetu. ",
        "Застосунок одразу видалить токен входу з телефона навіть без інтернету. ",
      )
    : "";
  return t(
    `Počet neodeslaných změn: ${pending}. Změny zůstanou v zařízení. ${token}Po odhlášení budou znovu dostupné až po přihlášení ke stejnému účtu přes internet. Odhlásit se?`,
    `Кількість ненадісланих змін: ${pending}. Зміни залишаться на пристрої. ${token}Після виходу вони знову стануть доступними лише після входу в той самий обліковий запис через інтернет. Вийти?`,
  );
}

const revoke = Effect.fn("session.revoke")(function* (config: ApiConfig, android: boolean) {
  if (android) yield* signOutAndroid(config);
  else yield* Browser.signOut(config).pipe(Effect.timeout(15_000));
});

export const signOutWithConsent = Effect.fn("session.signOutWithConsent")(function* <E, R>({
  host,
  config,
  android,
  confirm,
}: Consent<E, R>) {
  const pending = yield* host.pendingCount;
  if (pending > 0 && !(yield* confirm(warning(pending, android)))) return;
  let attempt = yield* host.beginSignOut(pending);
  while (attempt.kind === "changed") {
    if (!(yield* confirm(warning(attempt.pending, android)))) return;
    attempt = yield* host.beginSignOut(attempt.pending);
  }
  if (attempt.kind === "stale") return yield* host.wake;
  if (attempt.kind === "busy") return;
  const { attemptId, sessionEpoch } = attempt;
  const result = yield* Effect.result(revoke(config, android));
  if (result._tag === "Failure") {
    yield* host.cancelSignOut(attemptId);
    return yield* result.failure;
  }
  yield* host.finishSignOut({ attemptId, sessionEpoch });
});
