import { describe, expect, test } from "bun:test";
import {
  groupOptions,
  type ListboxKeyInput,
  type ListboxKeyResult,
  listboxKey,
  optionId,
} from "./listbox-keys";

const keys = ["ArrowDown", "ArrowUp", "Enter", " ", "Escape", "Tab", "Home", "End", "a"] as const;

/** An independent statement of the contract, written as lookups rather than branches. */
function oracle(input: ListboxKeyInput): ListboxKeyResult {
  const { key, open, active, count, select, initial } = input;
  const opens = select ? ["ArrowDown", "ArrowUp", "Enter", " "] : ["ArrowDown", "ArrowUp"];
  if (!open) {
    if (!opens.includes(key) || count === 0) return { action: "none" };
    const valid = initial !== undefined && initial >= 0 && initial < count;
    const fallback = key === "ArrowUp" ? count - 1 : 0;
    return { action: "open", active: valid ? initial : fallback };
  }
  if (key === "Escape" || key === "Tab") return { action: "close" };
  if (count === 0) return { action: "none" };
  const down = active < 0 ? 0 : (active + 1) % count;
  const up = active < 0 ? count - 1 : (active - 1 + count) % count;
  const moves = new Map([
    ["ArrowDown", down],
    ["ArrowUp", up],
    ...(select
      ? ([
          ["Home", 0],
          ["End", count - 1],
        ] as const)
      : []),
  ]);
  const move = moves.get(key);
  if (move !== undefined) return { action: "move", active: move };
  const picks = select ? ["Enter", " "] : ["Enter"];
  if (picks.includes(key) && active >= 0 && active < count) return { action: "pick", active };
  return { action: "none" };
}

/** Every input with at most five options, every active index and several initial values. */
function inputs(): readonly ListboxKeyInput[] {
  const all: ListboxKeyInput[] = [];
  for (const key of keys)
    for (const open of [false, true])
      for (const select of [false, true])
        for (let count = 0; count <= 5; count += 1)
          for (let active = -1; active <= count; active += 1) {
            const base = { key, open, active, count, select };
            all.push(base);
            for (const initial of [-1, 0, count - 1, count]) all.push({ ...base, initial });
          }
  return all;
}

describe("listbox keyboard contract", () => {
  test("every key, state and option count up to five agrees with the contract", () => {
    const all = inputs();
    expect(all.length).toBe(keys.length * 2 * 2 * (2 + 3 + 4 + 5 + 6 + 7) * 5);
    for (const input of all) {
      const result = listboxKey(input);
      expect(result).toEqual(oracle(input));
      const active = "active" in result ? result.active : 0;
      expect(active >= 0 && active < Math.max(1, input.count)).toBe(true);
    }
  });

  test("a text combobox leaves Enter with no active option to the field", () => {
    expect(listboxKey({ key: "Enter", open: true, active: -1, count: 3, select: false })).toEqual({
      action: "none",
    });
    expect(listboxKey({ key: " ", open: true, active: 1, count: 3, select: false })).toEqual({
      action: "none",
    });
  });

  test("a select opens on its current value and arrows wrap around", () => {
    expect(
      listboxKey({ key: "Enter", open: false, active: -1, count: 3, select: true, initial: 2 }),
    ).toEqual({ action: "open", active: 2 });
    expect(listboxKey({ key: "ArrowDown", open: true, active: 2, count: 3, select: true })).toEqual(
      { action: "move", active: 0 },
    );
    expect(listboxKey({ key: "ArrowUp", open: true, active: 0, count: 3, select: true })).toEqual({
      action: "move",
      active: 2,
    });
  });

  test("option ids are unique per list and index", () => {
    expect(optionId({ list: ":r1:", index: 0 })).toBe(":r1:-option-0");
    expect(optionId({ list: ":r1:", index: 1 })).not.toBe(optionId({ list: ":r2:", index: 1 }));
  });

  test("groups consecutive sectioned options while preserving flat indices", () => {
    interface SampleOption {
      readonly key: string;
      readonly section?: string;
    }
    const empty: readonly SampleOption[] = [];
    const flat: readonly SampleOption[] = [{ key: "a" }, { key: "b" }];
    const mixed: readonly SampleOption[] = [
      { key: "ks", section: "Pro tuto surovinu" },
      { key: "g", section: "Pro tuto surovinu" },
      { key: "ml", section: "Ostatní jednotky" },
      { key: "add" },
    ];
    expect(groupOptions(empty)).toEqual([]);
    expect(groupOptions(flat)).toEqual([
      {
        key: "0:",
        section: undefined,
        options: [
          { option: { key: "a" }, index: 0 },
          { option: { key: "b" }, index: 1 },
        ],
      },
    ]);
    expect(groupOptions(mixed)).toEqual([
      {
        key: "0:Pro tuto surovinu",
        section: "Pro tuto surovinu",
        options: [
          { option: { key: "ks", section: "Pro tuto surovinu" }, index: 0 },
          { option: { key: "g", section: "Pro tuto surovinu" }, index: 1 },
        ],
      },
      {
        key: "1:Ostatní jednotky",
        section: "Ostatní jednotky",
        options: [{ option: { key: "ml", section: "Ostatní jednotky" }, index: 2 }],
      },
      {
        key: "2:",
        section: undefined,
        options: [{ option: { key: "add" }, index: 3 }],
      },
    ]);
  });
});
