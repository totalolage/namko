import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as Schedule from "effect/Schedule";
import { useEffect, useState } from "react";
import { fork } from "../../runtime/request-intent";
import { api } from "../session/app-session";

const loadPhoto = Effect.fn("recipe.loadPhoto")(function* (id: string) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.get(`${api.origin}/api/photos/${encodeURIComponent(id)}`);
  // The recipe can reach the planner before its queued photo finishes uploading.
  if (response.status === 404) return yield* Effect.fail("PhotoNotReady" as const);
  if (response.status !== 200) return "";
  const bytes = yield* response.arrayBuffer;
  const type = response.headers["content-type"] ?? "image/jpeg";
  return `data:${type};base64,${Base64.encode(new Uint8Array(bytes))}`;
});

/** A stored photo as a data URI, or "" while it is missing, loading or unavailable. */
export function useStoredPhoto(id: string) {
  const [loaded, setLoaded] = useState({ id: "", uri: "" });
  useEffect(() => {
    if (id === "") return;
    return fork(
      loadPhoto(id).pipe(
        Effect.retry({
          while: (error) => error === "PhotoNotReady",
          times: 5,
          schedule: Schedule.exponential("250 millis"),
        }),
        Effect.tap((uri) => Effect.sync(() => setLoaded({ id, uri }))),
        Effect.ignore,
      ),
    );
  }, [id]);
  return loaded.id === id ? loaded.uri : "";
}
