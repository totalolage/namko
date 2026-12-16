import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { type ClientState, type Intent, project } from "../core";
import { freshId } from "../ids";
import { type PlanChange, planChange } from "./plan";

/** Each tap reads the projection after earlier local writes have published. */
export function makePlanWriter<R>(host: {
  readonly snapshot: () => { readonly client: Pick<ClientState, "membership" | "operations"> };
  readonly send: (intent: Intent) => Effect.Effect<void, never, R>;
}) {
  const writes = Semaphore.makeUnsafe(1);
  return (change: PlanChange) => {
    const membership = host.snapshot().client.membership;
    return writes.withPermits(1)(
      Effect.suspend(() => {
        const client = host.snapshot().client;
        if (client.membership !== membership) return Effect.void;
        const list = project(client.operations);
        if (!Arr.some(list.recipes, (r) => r.recipe === change.recipe)) return Effect.void;
        const intent = planChange(change)(list.plan, freshId);
        return intent === undefined ? Effect.void : host.send(intent);
      }),
    );
  };
}
