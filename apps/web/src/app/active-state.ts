import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type Household, HouseholdError } from "../household";

/** Work queued by one membership must never be applied to another. */
export const activeState = Effect.fn("activeState")(function* (
  household: Household["Service"],
  membership: string,
) {
  const latest = yield* Stream.runHead(household.states);
  const state = Option.getOrUndefined(latest);
  if (state?.membership !== membership || state.status !== "ready")
    return yield* HouseholdError.make({ reason: "stale", detail: "Household changed" });
  return state;
});
