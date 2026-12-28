import { expect, test } from "bun:test";
import { household } from "../operations-fixture";
import { sameJournal, watchForeground } from "./foreground";

function nativeSource() {
  let listener: (state: string) => void = () => undefined;
  return {
    addEventListener(_type: "change", next: (state: string) => void) {
      listener = next;
      return {
        remove: () => {
          listener = () => undefined;
        },
      };
    },
    emit: (state: string) => listener(state),
  };
}

test("an idle basket stays visible until returning to the foreground without new edits", () => {
  const home = household();
  home.send("f", { kind: "add", name: "Sůl", item: "salt", unit: "ks", amount: 1 });
  home.send("f", { kind: "buy", purchase: "p", item: "salt", unit: "ks", amount: 1 });
  const app = nativeSource();
  let visible = home.list();
  let updates = 0;
  const stop = watchForeground({ app })(() => {
    visible = home.list();
    updates++;
  });
  home.advance(21);
  app.emit("inactive");
  app.emit("background");
  expect(visible.rows).toHaveLength(1);
  app.emit("active");
  expect(visible.rows).toEqual([]);
  expect(visible.purchases).toHaveLength(1);
  stop();
  app.emit("active");
  expect(updates).toBe(1);
});

test("web refreshes on visibility return only and unregisters on unmount", () => {
  let updates = 0;
  const listeners = new Set<() => void>();
  const page = {
    visibilityState: "hidden",
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  const app = nativeSource();
  const stop = watchForeground({ app, page })(() => {
    updates++;
  });
  app.emit("active");
  for (const listener of listeners) listener();
  expect(updates).toBe(0);
  page.visibilityState = "visible";
  for (const listener of listeners) listener();
  expect(updates).toBe(1);
  stop();
  expect(listeners.size).toBe(0);
});

test("unchanged polling emissions keep the session clock stable while new operations advance it", () => {
  const first = [{ id: "op-1" }, { id: "op-2" }];
  const polledCopy = [{ id: "op-1" }, { id: "op-2" }];
  const extended = [{ id: "op-1" }, { id: "op-2" }, { id: "op-3" }];
  const replaced = [{ id: "op-1" }, { id: "op-x" }];
  expect(sameJournal({ previous: first, next: first })).toBe(true);
  expect(sameJournal({ previous: first, next: polledCopy })).toBe(true);
  expect(sameJournal({ previous: first, next: extended })).toBe(false);
  expect(sameJournal({ previous: first, next: replaced })).toBe(false);
});
