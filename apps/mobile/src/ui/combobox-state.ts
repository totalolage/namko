import { listboxKey } from "./listbox-keys";

/** A searchable field's list. */
export interface ComboboxState {
  readonly focused: boolean;
  /** Hidden after a pick or Escape until the next keystroke, arrow or press on the field. */
  readonly dismissed: boolean;
  readonly active: number;
}

export const restingCombobox: ComboboxState = { focused: false, dismissed: false, active: -1 };

/** The list shows while the field has focus, was not dismissed, and has options. */
export const comboboxView = ({
  state,
  count,
}: {
  readonly state: ComboboxState;
  readonly count: number;
}) => {
  const open = state.focused && !state.dismissed && count > 0;
  return { open, active: open && state.active < count ? state.active : -1 };
};

/**
 * Focus and blur keep a dismissed list hidden, so focus coming back from a sheet the list
 * opened does not reopen it. Typing, the arrows or a press on the field reopen it.
 */
export const focusCombobox =
  (focused: boolean) =>
  (state: ComboboxState): ComboboxState => ({
    ...state,
    focused,
    active: -1,
  });
export const hideCombobox = (state: ComboboxState): ComboboxState => ({
  ...state,
  dismissed: true,
  active: -1,
});
export const showCombobox =
  (active: number) =>
  (state: ComboboxState): ComboboxState => ({ ...state, dismissed: false, active });

export interface KeyStep<State> {
  readonly next: (state: State) => State;
  /** The option to choose, if the key picked one. */
  readonly pick: number | undefined;
  /** The key was the list's, so the control's default must not run. */
  readonly consumed: boolean;
}

const keep = <State>(state: State) => state;
const ignored = { next: keep, pick: undefined, consumed: false };

/**
 * A key on a searchable field. Tab and Escape hide the list without consuming the key, so Tab
 * still moves focus; Enter with no active option is left to submit the form.
 */
export function comboboxKey({
  key,
  state,
  count,
}: {
  readonly key: string;
  readonly state: ComboboxState;
  readonly count: number;
}): KeyStep<ComboboxState> {
  const result = listboxKey({ key, ...comboboxView({ state, count }), count, select: false });
  if (result.action === "none") return ignored;
  if (result.action === "close") return { next: hideCombobox, pick: undefined, consumed: false };
  if (result.action === "pick") return { next: hideCombobox, pick: result.active, consumed: true };
  return { next: showCombobox(result.active), pick: undefined, consumed: true };
}

/** A select's popup. */
export interface SelectState {
  readonly open: boolean;
  readonly active: number;
}

export const closedSelect: SelectState = { open: false, active: -1 };

export interface SelectStep extends KeyStep<SelectState> {
  /**
   * React Native Web also presses a focused trigger on Enter's keyup. When the list consumed the
   * Enter, that press must not toggle the list again.
   */
  readonly swallowPress: boolean;
}

const selectStep = (key: string, step: KeyStep<SelectState>): SelectStep => ({
  ...step,
  swallowPress: step.consumed && key === "Enter",
});

/** A key on a select trigger. Tab closes without consuming the key, so focus still moves. */
export function selectKey({
  key,
  state,
  count,
  current,
}: {
  readonly key: string;
  readonly state: SelectState;
  readonly count: number;
  /** The chosen option, which a closed select opens on. */
  readonly current: number;
}): SelectStep {
  const result = listboxKey({ key, ...state, count, select: true, initial: current });
  if (result.action === "none") return selectStep(key, ignored);
  const close = () => closedSelect;
  if (result.action === "close")
    return selectStep(key, { next: close, pick: undefined, consumed: key !== "Tab" });
  if (result.action === "pick")
    return selectStep(key, { next: close, pick: result.active, consumed: true });
  const open = { open: true, active: result.active };
  return selectStep(key, { next: () => open, pick: undefined, consumed: true });
}

/** A tap toggles the select, opening on the chosen option. */
export const toggleSelect =
  (current: number) =>
  (state: SelectState): SelectState =>
    state.open ? closedSelect : { open: true, active: current };
