import { describe, expect, test } from "bun:test";
import { createReducedMotionStore } from "./reduced-motion";

describe("reduced motion store", () => {
  test("a second mount reads the cached value immediately without re-querying", () => {
    let queries = 0;
    let listeners = 0;
    let deliverQuery: ((value: boolean) => void) | undefined;
    let emitChange: ((value: boolean) => void) | undefined;
    const store = createReducedMotionStore({
      initial: () => true,
      query: (onResult) => {
        queries += 1;
        deliverQuery = onResult;
      },
      listen: (onChange) => {
        listeners += 1;
        emitChange = onChange;
      },
    });

    expect(store.snapshot()).toBe(true);
    let notifications = 0;
    const unmountFirst = store.subscribe(() => {
      notifications += 1;
    });
    expect([queries, listeners]).toEqual([1, 1]);

    deliverQuery?.(false);
    expect(store.snapshot()).toBe(false);
    expect(notifications).toBe(1);
    unmountFirst();

    // Mounting a new screen reads the cached false on render 1 without starting a second query.
    expect(store.snapshot()).toBe(false);
    const unmountSecond = store.subscribe(() => {
      notifications += 1;
    });
    expect([queries, listeners]).toEqual([1, 1]);

    emitChange?.(false);
    expect(notifications).toBe(1);
    emitChange?.(true);
    expect(store.snapshot()).toBe(true);
    expect(notifications).toBe(2);
    unmountSecond();
  });
});
