import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const PageLocation = Schema.Struct({
  assign: Schema.declare((value): value is (url: string) => void => Predicate.isFunction(value)),
});

const ReloadableLocation = Schema.Struct({
  reload: Schema.declare((value): value is () => void => Predicate.isFunction(value)),
});

/**
 * Navigates the page in place. Schema only checks the shape: a decoded copy would call
 * `assign` without its Location receiver, which the browser rejects.
 */
export const assignLocation = (scope: typeof globalThis) => (url: string) => {
  const location = Reflect.get(scope, "location");
  if (Schema.is(PageLocation)(location)) location.assign(url);
};

/** Reloads the current web page in place so a newer PWA/web bundle takes over. */
export const reloadLocation = (scope: typeof globalThis) => () => {
  const location = Reflect.get(scope, "location");
  if (Schema.is(ReloadableLocation)(location)) location.reload();
};
