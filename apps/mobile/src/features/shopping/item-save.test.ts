import { expect, test } from "bun:test";
import { submitItem } from "./item-save";

test("item submission validates before queuing and ignores keyboard submit while busy", () => {
  const calls: string[] = [];
  const photo = { bytes: new Uint8Array([1]), type: "image/png" } as const;
  const edit = { kind: "set", item: "a", amount: 1, unit: "" } as const;
  const save = (pending: boolean) =>
    submitItem({
      pending,
      send: () => calls.push("send"),
      fail: (error) => calls.push(error),
      done: () => calls.push("done"),
      queue: (chosen, edits) => {
        expect(chosen).toBe(photo);
        expect(edits).toEqual([edit]);
        calls.push("queue");
      },
    });
  const result = { ok: true, value: edit } as const;
  save(true)(result, photo);
  save(true)(result, undefined);
  expect(calls).toEqual([]);
  save(false)({ ok: false, error: "invalid" }, photo);
  save(false)(result, photo);
  expect(calls).toEqual(["invalid", "queue"]);
  save(false)(result, undefined);
  expect(calls).toEqual(["invalid", "queue", "send", "done"]);
});
