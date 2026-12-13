import { expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  type Admission,
  type AdmissionFacts,
  admission,
  ancestors,
  canRemove,
  normalizeEmail,
  type RequestState,
} from "../src/household/policy";

const booleans = [false, true] as const;
const requests: ReadonlyArray<RequestState> = [
  "none",
  "pending",
  "approved",
  "declined",
  "superseded",
];

// Independent oracle written from TECHNICAL.md's household rules.
const oracle = (f: AdmissionFacts): Admission => {
  if (f.active) return "active";
  const rootSeat = f.seeded && !f.rootExists;
  if (rootSeat) return "activate-root";
  if (f.invited) return "accept-invitation";
  const deniedForever = f.removed || f.request === "approved" || f.request === "superseded";
  if (deniedForever) return "removed";
  if (f.request === "declined") return "declined";
  return f.request === "pending" ? "waiting" : "request";
};

test("admission matches the oracle for every combination of facts", () => {
  let cases = 0;
  for (const active of booleans)
    for (const seeded of booleans)
      for (const rootExists of booleans)
        for (const invited of booleans)
          for (const removed of booleans)
            for (const request of requests) {
              const facts = { active, seeded, rootExists, invited, removed, request };
              expect([facts, admission(facts)]).toEqual([facts, oracle(facts)]);
              cases++;
            }
  expect(cases).toBe(2 ** 5 * requests.length);
});

test("a removed or declined person never gets a request path back without an invitation", () => {
  for (const request of requests)
    for (const removed of booleans) {
      const result = admission({
        active: false,
        seeded: false,
        rootExists: true,
        invited: false,
        removed,
        request,
      });
      const mayRequest = !(removed || request === "declined");
      expect(mayRequest || result !== "request").toBe(true);
      expect(result).not.toBe("accept-invitation");
    }
});

/** Every parent assignment over four members where the root is "r". */
const trees = function* () {
  const others = ["a", "b", "c"] as const;
  const choices = ["r", "a", "b", "c"] as const;
  for (const pa of choices)
    for (const pb of choices)
      for (const pc of choices) {
        const parents = [pa, pb, pc];
        if (Arr.some(others, (m, i) => parents[i] === m)) continue;
        yield new Map<string, string | null>([
          ["r", null],
          ["a", pa],
          ["b", pb],
          ["c", pc],
        ]);
      }
};

test("only strict ancestors can remove, never the root, for every small tree", () => {
  let count = 0;
  for (const tree of trees()) {
    count++;
    for (const actor of tree.keys())
      for (const target of tree.keys()) {
        // Oracle: walk parents with a visited set.
        const chain: Array<string> = [];
        let at = tree.get(target) ?? null;
        while (at !== null && !chain.includes(at)) {
          chain.push(at);
          at = tree.get(at) ?? null;
        }
        const allowed = canRemove({ tree, actor, target });
        expect(allowed).toBe(chain.includes(actor));
        expect(target === "r" && allowed).toBe(false);
        expect(actor === target && !chain.includes(target) && allowed).toBe(false);
      }
  }
  // Each non-root member picks one of three other parents, cycles included.
  expect(count).toBe(27);
});

test("ancestry stops on a corrupt cycle", () => {
  const tree = new Map<string, string | null>([
    ["a", "b"],
    ["b", "a"],
  ]);
  expect(ancestors({ tree, member: "a" })).toEqual(["b", "a"]);
  expect(ancestors({ tree, member: "missing" })).toEqual([]);
});

test("emails are trimmed, lowercased and checked", () => {
  expect(normalizeEmail("  Ana@Example.TEST ")).toBe("ana@example.test");
  for (const bad of [
    "",
    "ana",
    "ana@",
    "@example.test",
    "a b@example.test",
    `${Str.repeat("a", 320)}@x.cz`,
  ]) {
    expect(normalizeEmail(bad)).toBeUndefined();
  }
});
