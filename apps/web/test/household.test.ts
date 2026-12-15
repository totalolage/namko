import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { createClient } from "../../../packages/core/src/client";
import { createMemoryStore } from "../../../packages/core/src/client-store";
import { makeHousehold } from "../src/local/household";

const origin = "https://namko.test";
const directory = { me: "m", members: [], requests: [], invitations: [] };
const visits: string[] = [];
const respond = (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  visits.push(url.pathname + url.search);
  if (url.pathname === "/api/household")
    return Response.json({ status: "active", membership: "m" });
  if (url.pathname === "/api/sync/pull")
    return Response.json({ operations: [], cursor: 0, more: false });
  if (url.pathname === "/api/household/members") return Response.json(directory);
  if (url.pathname === "/api/auth/sign-in/social") return Response.json({ url: "/google" });
  if (url.pathname === "/api/household/members/denied")
    return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json({});
};
const transport = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch)(
      Object.assign((input: RequestInfo | URL) => Promise.resolve(respond(input)), {
        preconnect: () => undefined,
      }),
    ),
  ),
);
const pulls = () => Arr.filter(visits, Str.startsWith("/api/sync/pull")).length;
const pulledAfter = (before: number) =>
  Effect.suspend(() => (pulls() > before ? Effect.void : Effect.fail("not yet"))).pipe(
    Effect.retry(Schedule.spaced("5 millis")),
    Effect.timeout("3 seconds"),
  );

test("the browser adapter scopes member actions and closes the local session on sign-out", () =>
  Effect.gen(function* () {
    const navigated: string[] = [];
    const online = yield* Queue.unbounded<void>();
    const store = createMemoryStore();
    const client = createClient({ origin, platform: "web", store: Effect.succeed(store) });
    const home = yield* makeHousehold(
      {
        origin,
        platform: "web",
        navigate: (url) => navigated.push(url),
        reconnects: Stream.fromQueue(online),
      },
      client,
    );
    yield* home.states.pipe(
      Stream.filter((s) => s.status === "ready"),
      Stream.runHead,
      Effect.timeout("3 seconds"),
    );
    // Regaining a connection catches up at once instead of waiting for the retry timer.
    const before = pulls();
    yield* Queue.offer(online, undefined);
    yield* pulledAfter(before);
    const members = yield* home.members;
    expect(members).toEqual(directory);
    yield* home.invite("someone@example.invalid");
    yield* home.decide({ id: "r", decision: "approve" });
    yield* home.remove("target");
    const refused = yield* Effect.flip(home.remove("denied"));
    expect(refused.reason).toBe("forbidden");
    yield* home.send({ kind: "join" });
    yield* home.sync;
    const id = yield* home.photo(new File([new Uint8Array([5])], "a.jpg", { type: "image/jpeg" }));
    expect(id.length).toBeGreaterThan(0);
    yield* home.signIn;
    yield* home.signOut;
    expect(navigated).toEqual(["/google", "/"]);
    expect(visits).toContain("/api/household/members?membership=m");
    expect(visits).toContain("/api/household/members/target?membership=m");
    const locked = yield* Effect.flip(home.members);
    expect(locked.reason).toBe("stale");
  }).pipe(Effect.scoped, Effect.provide(transport), Effect.runPromise));
