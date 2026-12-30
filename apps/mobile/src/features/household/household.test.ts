import { afterEach, describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import { setLocale } from "../../locale";
import { signIn, signOut } from "../session/auth";
import { type Directory, decide, invite, members, remove } from "./api";
import {
  decisionView,
  findRequest,
  indentsChildren,
  memberDetail,
  memberTree,
  normalizeEmail,
  removalMessage,
  removalNote,
  removalPreview,
  type TreeNode,
  validEmail,
} from "./tree";

afterEach(() => setLocale("cs"));

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

const fetchLayer = (fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch)(Object.assign(fetch, { preconnect: () => undefined })),
    ),
  );

function server(status: number, body: Schema.Json) {
  const seen: Seen[] = [];
  const layer = fetchLayer((input, init) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    return request
      .json()
      .catch(() => null)
      .then((json) => {
        seen.push({ method: request.method, url: request.url, body: json });
        return Response.json(body, { status });
      });
  });
  const run = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    effect.pipe(Effect.provide(layer), Effect.result, Effect.runPromise);
  return { seen, run };
}

const config = { origin: "https://h.example" };

const directory: Directory = {
  me: "f",
  members: [
    { membership: "m", email: "m@x.cz", name: "Marta", parent: "o", root: false, removable: true },
    { membership: "f", email: "f@x.cz", name: "Filip", parent: null, root: true, removable: false },
    { membership: "o", email: "o@x.cz", name: "Olena", parent: "f", root: false, removable: true },
  ],
  requests: [{ id: "r", email: "alex@example.org", name: "Alex" }],
  invitations: [
    { email: "jana@example.org", inviter: "o" },
    { email: "petr@example.org", inviter: "f" },
  ],
};

describe("household requests (H1–H6)", () => {
  test("reads the directory for the active membership", async () => {
    const api = server(200, directory);
    const result = await api.run(members(config, "f"));
    expect(result._tag === "Success" && result.success.requests).toHaveLength(1);
    expect(api.seen[0]?.url).toBe("https://h.example/api/household/members?membership=f");
  });

  test("invitations report invalid and duplicate addresses and fail offline", async () => {
    const created = server(201, { email: "a@b.cz", inviter: "f" });
    expect(await created.run(invite(config, { membership: "f", email: "a@b.cz" }))).toMatchObject({
      success: "invited",
    });
    expect(created.seen[0]?.body).toEqual({ membership: "f", email: "a@b.cz" });
    expect(
      await server(409, { error: "duplicate" }).run(
        invite(config, { membership: "f", email: "a@b.cz" }),
      ),
    ).toMatchObject({ success: "duplicate" });
    expect(
      await server(400, { error: "invalid" }).run(invite(config, { membership: "f", email: "x" })),
    ).toMatchObject({ success: "invalid" });
    expect(
      await server(500, { error: "boom" }).run(invite(config, { membership: "f", email: "x" })),
    ).toMatchObject({ _tag: "Failure" });
    const offline = fetchLayer(() => Promise.reject(new TypeError("offline")));
    const failed = await invite(config, { membership: "f", email: "a@b.cz" }).pipe(
      Effect.provide(offline),
      Effect.result,
      Effect.runPromise,
    );
    expect(failed).toMatchObject({ _tag: "Failure", failure: { _tag: "Offline" } });
  });

  test("a request decided elsewhere shows the first accepted decision", async () => {
    const mine = await server(200, { decision: "approve", by: "f" }).run(
      decide(config, { membership: "f", request: "r", decision: "approve" }),
    );
    expect(mine).toMatchObject({ success: { accepted: true, decided: { decision: "approve" } } });
    const theirs = await server(409, { decision: "decline", by: "o" }).run(
      decide(config, { membership: "f", request: "r", decision: "approve" }),
    );
    expect(theirs).toMatchObject({
      success: { accepted: false, decided: { decision: "decline", by: "o" } },
    });
    expect(
      await server(404, { error: "not-found" }).run(
        decide(config, { membership: "f", request: "r", decision: "approve" }),
      ),
    ).toMatchObject({ _tag: "Failure" });
  });

  test("removal reports success, a competing removal and forbidden targets", async () => {
    const api = server(200, { removed: "o" });
    expect(await api.run(remove(config, { membership: "f", target: "o" }))).toMatchObject({
      success: "removed",
    });
    expect(api.seen[0]).toMatchObject({
      method: "DELETE",
      url: "https://h.example/api/household/members/o?membership=f",
    });
    expect(
      await server(409, { error: "removed" }).run(remove(config, { membership: "f", target: "o" })),
    ).toMatchObject({ success: "gone" });
    expect(
      await server(403, { error: "forbidden" }).run(
        remove(config, { membership: "f", target: "f" }),
      ),
    ).toMatchObject({ success: "forbidden" });
    expect(
      await server(500, {}).run(remove(config, { membership: "f", target: "o" })),
    ).toMatchObject({ _tag: "Failure" });
  });

  test("sign-in hands the Google URL to the platform and sign-out posts JSON", async () => {
    const api = server(200, { url: "https://accounts.google.com/o", redirect: true });
    const opened: string[] = [];
    await api.run(signIn(config, (url) => opened.push(url)));
    expect(opened).toEqual(["https://accounts.google.com/o"]);
    expect(api.seen[0]?.body).toEqual({ provider: "google", callbackURL: "/app" });
    const out = server(200, { success: true });
    await out.run(signOut(config));
    expect(out.seen[0]?.url).toBe("https://h.example/api/auth/sign-out");
  });
});

const must = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("missing");
  return value;
};

describe("invitation tree", () => {
  test("nests each member under their inviter, siblings by name", () => {
    const outline = (nodes: readonly TreeNode[]): unknown =>
      Arr.map(nodes, (n) => [n.member.name, memberDetail(n), n.me, outline(n.children)]);
    expect(outline(memberTree(directory))).toEqual([
      [
        "Filip",
        "f@x.cz",
        true,
        [["Olena", "Pozval(a) Filip", false, [["Marta", "Pozval(a) Olena", false, []]]]],
      ],
    ]);
    const [root] = memberTree({
      ...directory,
      members: [
        ...directory.members,
        { ...must(directory.members[0]), membership: "a", name: "Adam", parent: "f" },
      ],
    });
    expect(Arr.map(must(root).children, (n) => n.member.name)).toEqual(["Adam", "Olena"]);
    expect(memberTree({ ...directory, members: [] })).toEqual([]);
  });

  test("branches stop indenting before names run out of room", () => {
    expect(Arr.map([0, 3, 4, 9], indentsChildren)).toEqual([true, true, false, false]);
  });

  test("removal moves children to the removed member's parent and lapses their invitations", () => {
    const preview = removalPreview("o")(directory);
    expect(preview?.newParent).toBe("Filip");
    expect(Arr.map(preview?.children ?? [], (m) => m.name)).toEqual(["Marta"]);
    expect(Arr.map(preview?.invitations ?? [], (i) => i.email)).toEqual(["jana@example.org"]);
    expect(removalPreview("nobody")(directory)).toBeUndefined();
    expect(removalPreview("o")(undefined)).toBeUndefined();
    expect(removalNote(must(preview))).toEqual({
      title: "Členové pod ním zůstanou",
      body: "Marta budou nově pod: Filip. Zrušíme nevyužité pozvánky (1). Po připojení odstraníme data domácnosti z jeho zařízení.",
    });
    expect(removalNote(must(removalPreview("m")(directory))).title).toBe(
      "Nemá pod sebou další členy",
    );
    expect(removalMessage("gone")).toBe("Člen už byl odebrán.");
  });

  test("a decision shows who decided first and invitations supersede requests", () => {
    expect(Option.isNone(findRequest("r")(undefined))).toBe(true);
    expect(Option.getOrThrow(findRequest("r")(directory)).name).toBe("Alex");
    const ours = decisionView({ accepted: true, decided: { decision: "approve", by: "f" } });
    expect(ours(directory)).toEqual({
      title: "Hotovo",
      note: "Rozhodnutí uloženo",
      body: "Filip žádost schválil(a).",
    });
    const theirs = decisionView({ accepted: false, decided: { decision: "decline", by: "x" } });
    expect(theirs(undefined).body).toBe("Člen domácnosti žádost zamítl(a).");
    expect(theirs(undefined).title).toBe("Žádost už je vyřízená");
    const joined = decisionView({ accepted: false, decided: { decision: "superseded", by: null } });
    expect(joined(directory).body).toBe("Mezitím se přidal(a) přes pozvánku.");
  });

  test("tree copy follows the active language at call time", () => {
    setLocale("uk");
    const preview = must(removalPreview("o")(directory));
    expect(removalNote(preview)).toEqual({
      title: "Члени під ним залишаться",
      body: "Marta тепер будуть під: Filip. Скасуємо невикористані запрошення (1). Після підключення видалимо дані домівки з його пристрою.",
    });
    expect(removalMessage("forbidden")).toBe("Ви не можете видалити цього члена.");
    const ours = decisionView({ accepted: true, decided: { decision: "approve", by: "f" } });
    expect(ours(directory)).toEqual({
      title: "Готово",
      note: "Рішення збережено",
      body: "Filip схвалив(ла) запит.",
    });
    const theirs = decisionView({ accepted: false, decided: { decision: "decline", by: "x" } });
    expect(theirs(undefined).body).toBe("Член домівки відхилив(ла) запит.");
    setLocale("cs");
    expect(removalMessage("forbidden")).toBe("Tohoto člena odebrat nemůžete.");
  });

  test("normalizes and validates Google addresses", () => {
    expect(normalizeEmail(" Alex@Example.ORG ")).toBe("alex@example.org");
    expect(validEmail("alex@example.org")).toBe(true);
    expect(validEmail("alex@")).toBe(false);
  });
});
