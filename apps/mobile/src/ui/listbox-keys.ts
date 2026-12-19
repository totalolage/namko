/** The id of option `index` in listbox `list`, for aria-activedescendant. */
export const optionId = ({ list, index }: { readonly list: string; readonly index: number }) =>
  `${list}-option-${index}`;

/** What a key does to a listbox popup. No active option is -1. */
export type ListboxKeyResult =
  | { readonly action: "move"; readonly active: number }
  | { readonly action: "open"; readonly active: number }
  | { readonly action: "pick"; readonly active: number }
  | { readonly action: "close" }
  | { readonly action: "none" };

export interface ListboxKeyInput {
  readonly key: string;
  readonly open: boolean;
  readonly active: number;
  readonly count: number;
  /**
   * A select-only trigger also opens and picks on Space; a text combobox leaves Space and
   * Home/End to the input.
   */
  readonly select: boolean;
  /** The option a closed select opens on, usually the current value. */
  readonly initial?: number;
}

const none = { action: "none" } as const;

const step = (active: number, count: number, by: 1 | -1) => {
  if (active < 0) return by === 1 ? 0 : count - 1;
  return (active + by + count) % count;
};

function closedKey(input: ListboxKeyInput): ListboxKeyResult {
  const opener =
    input.key === "ArrowDown" ||
    input.key === "ArrowUp" ||
    (input.select && (input.key === "Enter" || input.key === " "));
  if (!opener || input.count === 0) return none;
  const initial = input.initial ?? -1;
  if (initial >= 0 && initial < input.count) return { action: "open", active: initial };
  return { action: "open", active: input.key === "ArrowUp" ? input.count - 1 : 0 };
}

const pickKeys = (select: boolean) => (select ? ["Enter", " "] : ["Enter"]);

function openKey(input: ListboxKeyInput): ListboxKeyResult {
  const { key, active, count, select } = input;
  if (key === "Escape" || key === "Tab") return { action: "close" };
  if (count === 0) return none;
  if (key === "ArrowDown") return { action: "move", active: step(active, count, 1) };
  if (key === "ArrowUp") return { action: "move", active: step(active, count, -1) };
  if (select && key === "Home") return { action: "move", active: 0 };
  if (select && key === "End") return { action: "move", active: count - 1 };
  if (pickKeys(select).includes(key) && active >= 0 && active < count)
    return { action: "pick", active };
  return none;
}

/**
 * The WAI-ARIA combobox keyboard contract shared by the searchable field and the select: arrows
 * open and move with wrap-around, Enter picks the active option, Escape and Tab close. A key with
 * no listbox meaning, such as Enter with no active option, is left to the control.
 */
export const listboxKey = (input: ListboxKeyInput): ListboxKeyResult =>
  input.open ? openKey(input) : closedKey(input);

interface IndexedOption<T> {
  readonly option: T;
  readonly index: number;
}

interface OptionGroup<T> {
  readonly key: string;
  readonly section: string | undefined;
  readonly options: readonly IndexedOption<T>[];
}

/**
 * Groups consecutive options sharing the same `section` while preserving each option's flat index
 * for keyboard navigation and `aria-activedescendant`.
 */
export function groupOptions<T extends { readonly section?: string | undefined }>(
  options: readonly T[],
): readonly OptionGroup<T>[] {
  const groups: {
    readonly key: string;
    readonly section: string | undefined;
    readonly options: IndexedOption<T>[];
  }[] = [];
  for (const [index, option] of options.entries()) {
    const last = groups.at(-1);
    if (last !== undefined && last.section === option.section) {
      last.options.push({ option, index });
    } else {
      groups.push({
        key: `${groups.length}:${option.section ?? ""}`,
        section: option.section,
        options: [{ option, index }],
      });
    }
  }
  return groups;
}
