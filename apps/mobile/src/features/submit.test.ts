import { expect, test } from "bun:test";
import type { Intent } from "./core";
import { removeIntent } from "./shopping/draft";
import { collect, submit } from "./submit";

const a = removeIntent({ item: "i", unit: "ks" });

function recorder() {
  const sent: (readonly Intent[])[] = [];
  const failed: string[] = [];
  let finished = 0;
  const handlers = {
    send: (...intents: readonly Intent[]) => {
      sent.push(intents);
    },
    fail: (error: string) => {
      failed.push(error);
    },
    done: () => {
      finished += 1;
    },
  };
  return { sent, failed, handlers, finished: () => finished };
}

test("a valid form sends every intent once and then finishes", () => {
  const out = recorder();
  submit(out.handlers)({ ok: true, value: [a, a] });
  submit(out.handlers)({ ok: true, value: a });
  expect(out.sent).toEqual([[a, a], [a]]);
  expect(out.finished()).toBe(2);
  submit(out.handlers)({ ok: false, error: "Zadejte číslo." });
  expect(out.failed).toEqual(["Zadejte číslo."]);
  expect(out.sent).toHaveLength(2);
  expect(out.finished()).toBe(2);
});

test("collect stops at the first invalid intent", () => {
  expect(collect([{ ok: true, value: a }])).toEqual({ ok: true, value: [a] });
  expect(
    collect([
      { ok: true, value: a },
      { ok: false, error: "x" },
    ]),
  ).toEqual({
    ok: false,
    error: "x",
  });
});
