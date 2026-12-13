import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** What registration needs from the page. */
export interface RegisterEnv {
  readonly os: string;
  readonly dev: boolean;
  readonly serviceWorker:
    | { readonly register: (url: string, options: { readonly scope: string }) => Promise<unknown> }
    | undefined;
}

/**
 * Registers the PWA worker for the installed web build. Development and native builds
 * skip it, and a failed registration leaves the app working from the network.
 */
export const registerWorker =
  (scope: string) =>
  (env: RegisterEnv): boolean => {
    if (env.os !== "web" || env.dev || env.serviceWorker === undefined) return false;
    env.serviceWorker.register(`${scope}sw.js`, { scope }).catch(() => undefined);
    return true;
  };

const Container = Schema.Struct({
  register: Schema.declare(
    (value): value is (url: string, options: { readonly scope: string }) => Promise<unknown> =>
      Predicate.isFunction(value),
  ),
});

/**
 * The page's ServiceWorkerContainer itself. Schema only checks the shape: a decoded copy
 * would call `register` without its receiver, which the browser rejects.
 */
export const serviceWorkerOf = (scope: typeof globalThis): RegisterEnv["serviceWorker"] => {
  const container = Reflect.get(Reflect.get(scope, "navigator") ?? {}, "serviceWorker");
  return Schema.is(Container)(container) ? container : undefined;
};
