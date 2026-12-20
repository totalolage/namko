import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import {
  type ComponentRef,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type KeyDownEvent, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "./art";
import { cn } from "./cn";
import { closedSelect, type SelectState, selectKey, toggleSelect } from "./combobox-state";
import { FieldFrame } from "./field-frame";
import { Floating, type FloatingLayout } from "./floating";
import { groupOptions, optionId } from "./listbox-keys";

const leaf = "#14573b";

/** The shared dropdown chevron, 14 px from the trailing edge. Controls reserve 40 px (pr-10) for it. */
export function Chevron() {
  return (
    <View className="absolute top-0 right-3.5 bottom-0 justify-center" pointerEvents="none">
      <Icon color={leaf} name="open" size={14} />
    </View>
  );
}

export interface MenuOption {
  readonly key: string;
  readonly title: string;
  readonly detail?: string;
  readonly section?: string | undefined;
  readonly add?: boolean;
  /** A combobox keeps its list open after this option, which only changes what the list offers. */
  readonly keepOpen?: boolean;
  readonly onPress: () => void;
}

/** Keeps the keyboard-active option visible as the arrows move through a long list. */
function useRevealActive(list: string, active: number) {
  useEffect(() => {
    if (Platform.OS !== "web" || active < 0) return;
    const page = Reflect.get(globalThis, "document");
    page?.getElementById(optionId({ list, index: active }))?.scrollIntoView({ block: "nearest" });
  }, [list, active]);
}

function OptionRow(props: {
  readonly option: MenuOption;
  readonly id: string;
  readonly active: boolean;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const { option } = props;
  return (
    <Pressable
      aria-selected={props.selected}
      className={cn(
        props.active ? "bg-line" : option.add === true ? "bg-soft" : "bg-white",
        "min-h-11.5 flex-row items-center justify-between gap-3 border-b border-line px-3.5 py-2.5",
      )}
      id={props.id}
      onPress={props.onPress}
      role="option"
      tabIndex={-1}
    >
      <Text
        className={cn(option.add === true ? "font-bold text-leaf" : "text-ink", "shrink text-base")}
      >
        {option.title}
      </Text>
      {option.detail !== undefined && option.detail !== "" && (
        <Text className="shrink-0 text-sm text-muted">{option.detail}</Text>
      )}
    </Pressable>
  );
}

export interface ListboxProps {
  readonly id: string;
  readonly label: string;
  readonly options: readonly MenuOption[];
  /** The keyboard-active option, or -1. */
  readonly active: number;
  /** The chosen option of a select, or -1. */
  readonly selected?: number;
  readonly layout: FloatingLayout;
  readonly onPick: (index: number) => void;
  /** Lets a text field keep focus while a finger or pointer is on the list. */
  readonly preserveFocus?: boolean;
  /** Runs on web pointerdown inside the list so a combobox can guard a premature blur. */
  readonly onListPointerDown?: () => void;
}

/** React Native's Role type lacks listbox/group/presentation; React Native Web forwards them. */
const listboxRole: Readonly<Record<string, string>> = { role: "listbox" };
const groupRole: Readonly<Record<string, string>> = { role: "group" };
const presentationRole: Readonly<Record<string, string>> = { role: "presentation" };

interface PreventableEvent {
  readonly preventDefault: () => void;
}

const preventDefault = (event: PreventableEvent) => {
  event.preventDefault();
};

/** React Native's ViewProps lacks onMouseDown; React Native Web forwards it from mouseProps. */
const webMouseDown = (
  preserveFocus: boolean | undefined,
): Readonly<Record<string, (event: PreventableEvent) => void>> =>
  Platform.OS === "web" && preserveFocus === true ? { onMouseDown: preventDefault } : {};

const webPointerDown = (
  preserveFocus: boolean | undefined,
  onListPointerDown: (() => void) | undefined,
) =>
  Platform.OS === "web" && preserveFocus === true
    ? (event: PreventableEvent) => {
        event.preventDefault();
        onListPointerDown?.();
      }
    : undefined;

function SectionHeader({ title }: { readonly title: string }) {
  return (
    <View {...presentationRole} className="border-b border-line bg-card px-3.5 py-1.5">
      <Text className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</Text>
    </View>
  );
}

/** A floating option list. An add option is emphasised; the active option is highlighted. */
export function Listbox(props: ListboxProps) {
  useRevealActive(props.id, props.active);
  const selected = props.selected ?? props.active;
  return (
    <ScrollView
      aria-label={props.label}
      id={props.id}
      keyboardShouldPersistTaps="always"
      nestedScrollEnabled
      onContentSizeChange={(_, height) => props.layout.onContentHeight(height)}
      // Stop the browser moving focus before click on both pointerdown and synthetic mousedown
      // (iOS WebKit bug 322721 ignores pointerdown.preventDefault() for elements with click handlers).
      onPointerDown={webPointerDown(props.preserveFocus, props.onListPointerDown)}
      {...webMouseDown(props.preserveFocus)}
      {...listboxRole}
      className="grow-0 rounded-xl border border-outline bg-white shadow-lg"
      style={{ maxHeight: props.layout.maxHeight }}
    >
      {Arr.map(groupOptions(props.options), (group) => {
        const rows = Arr.map(group.options, ({ option, index }) => (
          <OptionRow
            active={index === props.active}
            id={optionId({ list: props.id, index })}
            key={option.key}
            onPress={() => props.onPick(index)}
            option={option}
            selected={index === selected}
          />
        ));
        if (group.section === undefined) return rows;
        return (
          <View {...groupRole} aria-label={group.section} key={group.key}>
            <SectionHeader title={group.section} />
            {rows}
          </View>
        );
      })}
    </ScrollView>
  );
}

interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps {
  readonly label: ReactNode;
  readonly accessibilityLabel: string;
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}

type Trigger = ComponentRef<typeof View>;

function useSelect(props: SelectProps) {
  const trigger = useRef<Trigger>(null);
  const [state, setState] = useState<SelectState>(closedSelect);
  const [focused, setFocused] = useState(false);
  const swallowed = useSwallowedPress();
  const current = chosenIndex(props);
  const pick = selectPicker({ props, setState, trigger });
  return {
    trigger,
    state,
    focused,
    current,
    close: () => setState(closedSelect),
    pick,
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onKeyDown: selectKeyHandler({
      state,
      current,
      count: props.options.length,
      setState,
      swallowed,
      pick,
    }),
    onPress: () => swallowed.unless(() => setState(toggleSelect(current))),
  };
}

/** Remembers that a consumed Enter will also arrive as a press, and swallows that press. */
function useSwallowedPress() {
  const swallow = useRef<boolean>(false);
  return {
    set: (value: boolean) => {
      swallow.current = value;
    },
    unless: (run: () => void) => {
      const swallowed = swallow.current;
      swallow.current = false;
      if (!swallowed) run();
    },
  };
}

function chosenIndex(props: SelectProps) {
  return Arr.findFirstIndex(props.options, (option) => option.value === props.value).pipe(
    Option.getOrElse(() => -1),
  );
}

/** Picking closes the list and returns focus to the trigger, so keyboard users stay in place. */
function selectPicker(input: {
  readonly props: SelectProps;
  readonly setState: (state: SelectState) => void;
  readonly trigger: RefObject<Trigger | null>;
}) {
  return (index: number) => {
    input.setState(closedSelect);
    Option.map(Arr.get(input.props.options, index), (option) => input.props.onChange(option.value));
    focusOnWeb(input.trigger);
  };
}

function focusOnWeb(trigger: RefObject<Trigger | null>) {
  if (Platform.OS === "web") trigger.current?.focus();
}

function selectKeyHandler(input: {
  readonly state: SelectState;
  readonly current: number;
  readonly count: number;
  readonly setState: (next: (state: SelectState) => SelectState) => void;
  readonly swallowed: ReturnType<typeof useSwallowedPress>;
  readonly pick: (index: number) => void;
}) {
  return (event: KeyDownEvent) => {
    const { state, count, current } = input;
    const step = selectKey({ key: event.nativeEvent.key, state, count, current });
    input.setState(step.next);
    input.swallowed.set(step.swallowPress);
    if (step.consumed) event.preventDefault();
    if (step.pick !== undefined) input.pick(step.pick);
  };
}

/**
 * A labelled dropdown sized like a text field. Its options float over the form, under the
 * trigger or above it when there is more room, and follow the WAI-ARIA select-only combobox
 * keyboard contract on the web. A tap elsewhere, Escape or Back close it.
 */
export function Select(props: SelectProps) {
  const { placeholder = "" } = props;
  const list = useId();
  const select = useSelect(props);
  const { state, current } = select;
  const shown = props.options[current]?.label ?? placeholder;
  return (
    <FieldFrame
      active={state.open || select.focused}
      className="min-w-0 flex-1"
      label={props.label}
    >
      <Pressable
        accessibilityLabel={props.accessibilityLabel}
        aria-activedescendant={
          state.open && state.active >= 0 ? optionId({ list, index: state.active }) : undefined
        }
        aria-controls={state.open ? list : undefined}
        aria-expanded={state.open}
        aria-haspopup="listbox"
        accessibilityValue={{ text: shown }}
        className="min-h-12 justify-center rounded-xl pr-10 pl-3 outline-none"
        onBlur={select.onBlur}
        onFocus={select.onFocus}
        onKeyDown={select.onKeyDown}
        onPress={select.onPress}
        ref={select.trigger}
        role="combobox"
      >
        <Text
          className={cn(current >= 0 ? "text-ink" : "text-muted", "text-base")}
          numberOfLines={1}
        >
          {shown}
        </Text>
        <Chevron />
      </Pressable>
      <Floating anchor={select.trigger} backdrop onDismiss={select.close} open={state.open}>
        {(layout) => (
          <Listbox
            active={state.active}
            id={list}
            label={props.accessibilityLabel}
            layout={layout}
            onPick={select.pick}
            options={Arr.map(props.options, (option) => ({
              key: option.value,
              title: option.label,
              onPress: () => undefined,
            }))}
            selected={current}
          />
        )}
      </Floating>
    </FieldFrame>
  );
}
