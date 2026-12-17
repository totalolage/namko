import { describe, expect, test } from "bun:test";
import {
  closedSelect,
  comboboxKey,
  comboboxView,
  focusCombobox,
  hideCombobox,
  restingCombobox,
  selectKey,
  showCombobox,
  toggleSelect,
} from "./combobox-state";

describe("searchable field list", () => {
  test("shows only while focused, not dismissed, and with options", () => {
    const focused = focusCombobox(true)(restingCombobox);
    expect(comboboxView({ state: focused, count: 2 })).toEqual({ open: true, active: -1 });
    expect(comboboxView({ state: focused, count: 0 }).open).toBe(false);
    expect(comboboxView({ state: restingCombobox, count: 2 }).open).toBe(false);
    expect(comboboxView({ state: hideCombobox(focused), count: 2 }).open).toBe(false);
  });

  test("an active option past a shrunken list is dropped", () => {
    const state = showCombobox(4)(focusCombobox(true)(restingCombobox));
    expect(comboboxView({ state, count: 5 }).active).toBe(4);
    expect(comboboxView({ state, count: 3 }).active).toBe(-1);
  });

  test("focus coming back after a pick keeps the list hidden until typing or a press", () => {
    const picked = hideCombobox(showCombobox(1)(focusCombobox(true)(restingCombobox)));
    const away = focusCombobox(false)(picked);
    const back = focusCombobox(true)(away);
    expect(comboboxView({ state: back, count: 3 }).open).toBe(false);
    expect(comboboxView({ state: showCombobox(-1)(back), count: 3 })).toEqual({
      open: true,
      active: -1,
    });
  });

  test("keys move, pick, hide or fall through to the field", () => {
    const open = focusCombobox(true)(restingCombobox);
    const down = comboboxKey({ key: "ArrowDown", state: open, count: 3 });
    expect(down.consumed).toBe(true);
    const moved = down.next(open);
    expect(comboboxView({ state: moved, count: 3 }).active).toBe(0);
    const enter = comboboxKey({ key: "Enter", state: moved, count: 3 });
    expect(enter).toMatchObject({ pick: 0, consumed: true });
    expect(comboboxView({ state: enter.next(moved), count: 3 }).open).toBe(false);
    const submit = comboboxKey({ key: "Enter", state: open, count: 3 });
    expect(submit).toMatchObject({ pick: undefined, consumed: false });
    expect(submit.next(open)).toBe(open);
    const tab = comboboxKey({ key: "Tab", state: open, count: 3 });
    expect(tab).toMatchObject({ pick: undefined, consumed: false });
    expect(tab.next(open).dismissed).toBe(true);
  });

  test("an arrow reopens a dismissed list", () => {
    const hidden = hideCombobox(focusCombobox(true)(restingCombobox));
    const step = comboboxKey({ key: "ArrowUp", state: hidden, count: 3 });
    expect(comboboxView({ state: step.next(hidden), count: 3 })).toEqual({ open: true, active: 2 });
  });
});

describe("select popup", () => {
  test("a tap toggles open on the chosen option", () => {
    const opened = toggleSelect(1)(closedSelect);
    expect(opened).toEqual({ open: true, active: 1 });
    expect(toggleSelect(1)(opened)).toBe(closedSelect);
  });

  test("Enter opens, picks, and swallows the press that follows its keyup", () => {
    const opening = selectKey({ key: "Enter", state: closedSelect, count: 3, current: 2 });
    expect(opening).toMatchObject({ pick: undefined, consumed: true, swallowPress: true });
    const open = opening.next(closedSelect);
    expect(open).toEqual({ open: true, active: 2 });
    const picking = selectKey({ key: "Enter", state: open, count: 3, current: 2 });
    expect(picking).toMatchObject({ pick: 2, consumed: true, swallowPress: true });
    expect(picking.next(open)).toBe(closedSelect);
  });

  test("arrows and Space never swallow a later pointer press", () => {
    for (const key of ["ArrowDown", "ArrowUp", " "]) {
      const step = selectKey({ key, state: closedSelect, count: 3, current: -1 });
      expect(step.consumed).toBe(true);
      expect(step.swallowPress).toBe(false);
    }
  });

  test("Tab closes but still moves focus; unrelated keys pass through", () => {
    const open = { open: true, active: 0 };
    const tab = selectKey({ key: "Tab", state: open, count: 3, current: 0 });
    expect(tab).toMatchObject({ consumed: false, swallowPress: false });
    expect(tab.next(open)).toBe(closedSelect);
    const escaped = selectKey({ key: "Escape", state: open, count: 3, current: 0 });
    expect(escaped.consumed).toBe(true);
    const other = selectKey({ key: "a", state: open, count: 3, current: 0 });
    expect(other).toMatchObject({ consumed: false, pick: undefined });
    expect(other.next(open)).toBe(open);
  });
});
