import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import { useEffect, useState } from "react";
import { Image } from "react-native";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { Text } from "../../ui/text";
import { api } from "../session/app-session";

const loadPhoto = Effect.fn("recipe.loadPhoto")(function* (id: string) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.get(`${api.origin}/api/photos/${encodeURIComponent(id)}`);
  if (response.status !== 200) return "";
  const bytes = yield* response.arrayBuffer;
  const type = response.headers["content-type"] ?? "image/jpeg";
  return `data:${type};base64,${Base64.encode(new Uint8Array(bytes))}`;
});

export function RecipePhoto({ id }: { readonly id: string }) {
  const [uri, setUri] = useState("");
  useEffect(
    () =>
      fork(
        loadPhoto(id).pipe(
          Effect.tap((value) => Effect.sync(() => setUri(value))),
          Effect.ignore,
        ),
      ),
    [id],
  );
  return uri === "" ? (
    <Text variant="small">
      {t("Fotka bude dostupná po synchronizaci.", "Фото буде доступне після синхронізації.")}
    </Text>
  ) : (
    <Image
      accessibilityLabel={t("Fotka receptu", "Фото рецепта")}
      className="h-48 w-full rounded-2xl"
      source={{ uri }}
    />
  );
}
