import * as Arr from "effect/Array";
import * as Str from "effect/String";

/** One complete web build: the scope it serves and every public asset it may load. */
export interface Build {
  readonly version: string;
  /** The PWA scope and navigation shell URL, such as `/app/`. */
  readonly scope: string;
  /** Versioned public assets, lazy chunks included, as absolute paths. */
  readonly assets: readonly string[];
}

/** The part of the Cache API the worker uses. */
export interface CacheLike {
  readonly add: (request: string) => Promise<void>;
  readonly put: (request: string, response: Response) => Promise<void>;
  readonly match: (request: Request | string) => Promise<Response | undefined>;
}

export interface CachesLike {
  readonly open: (name: string) => Promise<CacheLike>;
  readonly keys: () => Promise<readonly string[]>;
  readonly delete: (name: string) => Promise<boolean>;
  readonly match: (
    request: Request | string,
    options: { cacheName: string },
  ) => Promise<Response | undefined>;
}

interface WorkerEnv {
  readonly caches: CachesLike;
  readonly fetch: (request: Request) => Promise<Response>;
  readonly origin: string;
}

interface Context {
  readonly env: WorkerEnv;
  readonly build: Build;
}

/** The worker's lifecycle and fetch handling for one build. */
export function worker(context: Context) {
  return {
    install: () => install(context),
    activate: () => activate(context),
    handles: handles(context),
    respond: respond(context),
  };
}

const prefix = "namko-";
export const cacheName = (build: Pick<Build, "version">) => `${prefix}${build.version}`;

/**
 * Precaches every asset, then the shell. `cache.add` rejects on a failed or non-OK
 * response, so an incomplete build never finishes installing and never activates.
 */
function install({ env, build }: Context): Promise<unknown> {
  return env.caches.open(cacheName(build)).then((cache) =>
    each(
      build.assets,
      (asset) => cache.add(asset),
      () => cache.add(build.scope),
    ),
  );
}

/**
 * Marks this build active and removes stale Namko caches. The previously active build
 * stays, so a tab still running it can load its lazy chunks. Other caches are untouched.
 */
function activate(context: Context): Promise<unknown> {
  const current = cacheName(context.build);
  return context.env.caches.keys().then((names) => {
    const older = Arr.filter(names, (name) => Str.startsWith(prefix)(name) && name !== current);
    const sequences = new Map<string, number>();
    return each(older, readSequence({ context, sequences }), () =>
      retire({ context, older, previous: latest(sequences) }),
    );
  });
}

/** Stamps this build after the previous one, then deletes every other older build. */
function retire(input: {
  readonly context: Context;
  readonly older: readonly string[];
  readonly previous: readonly [string, number] | undefined;
}) {
  const { env } = input.context;
  const stale = Arr.filter(input.older, (name) => name !== input.previous?.[0]);
  const next = (input.previous?.[1] ?? -1) + 1;
  return stamp(input.context)(next, input.previous?.[0]).then(() =>
    each(
      stale,
      (name) => env.caches.delete(name),
      () => env.caches.keys(),
    ),
  );
}

/** Requests the worker answers. Everything else, API calls included, goes to the network. */
const handles =
  ({ env, build }: Context) =>
  (request: Request) => {
    if (request.method !== "GET") return false;
    const url = new URL(request.url);
    if (url.origin !== env.origin) return false;
    return Str.startsWith(build.scope)(url.pathname) && !Str.startsWith("/api/")(url.pathname);
  };

/** Prefer current assets. Only the last activated build can supply an old tab's lazy chunks. */
const respond =
  (context: Context) =>
  (request: Request): Promise<Response> => {
    const { env, build } = context;
    const current = { cacheName: cacheName(build) };
    const navigation = request.mode === "navigate";
    return env.caches
      .match(navigation ? build.scope : request, current)
      .then((hit) => hit ?? (navigation ? env.fetch(request) : previousAsset(context, request)));
  };

function previousAsset({ env, build }: Context, request: Request) {
  return env.caches
    .match(marker(build), { cacheName: cacheName(build) })
    .then((record) => {
      const previous = record?.headers.get(previousHeader) ?? "";
      return previous !== "" ? env.caches.match(request, { cacheName: previous }) : undefined;
    })
    .then((hit: Response | undefined) => hit ?? env.fetch(request));
}

// Activation order lives in each build's cache so stale builds can be told from the previous one.
const marker = (build: Pick<Build, "scope">) => `${build.scope}__namko/activated`;
const previousHeader = "x-namko-previous";
const sequenceHeader = "x-namko-sequence";

const readSequence =
  (input: { readonly context: Context; readonly sequences: Map<string, number> }) =>
  (name: string) =>
    input.context.env.caches
      .open(name)
      .then((cache) => cache.match(marker(input.context.build)))
      .then((hit) => input.sequences.set(name, sequenceOf(hit)));

const stamp =
  ({ env, build }: Context) =>
  (sequence: number, previous: string | undefined) =>
    env.caches.open(cacheName(build)).then((cache) => {
      const headers = { [sequenceHeader]: String(sequence), [previousHeader]: previous ?? "" };
      return cache.put(marker(build), new Response(null, { headers }));
    });

const sequenceOf = (response: Response | undefined) =>
  Number(response?.headers.get(sequenceHeader) ?? -1);

/** The most recently activated build among the older caches, if any was activated. */
function latest(sequences: ReadonlyMap<string, number>) {
  let best: readonly [string, number] | undefined;
  for (const entry of sequences)
    if (entry[1] >= 0 && (best === undefined || entry[1] > best[1])) best = entry;
  return best;
}

/** Runs `step` over `items` one at a time, then `done`. Stops at the first rejection. */
function each<A>(
  items: readonly A[],
  step: (item: A) => Promise<unknown>,
  done: () => Promise<unknown>,
): Promise<unknown> {
  const [first, ...rest] = items;
  return first === undefined ? done() : step(first).then(() => each(rest, step, done));
}
