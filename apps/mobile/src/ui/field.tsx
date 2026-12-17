import {
  type ComponentRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useId,
  useRef,
  useState,
} from "react";
import { Text, TextInput, type TextInputKeyPressEvent, View } from "react-native";
import { cn } from "./cn";
import {
  type ComboboxState,
  comboboxKey,
  comboboxView,
  focusCombobox,
  hideCombobox,
  restingCombobox,
  showCombobox,
} from "./combobox-state";
import { Floating } from "./floating";
import { optionId } from "./listbox-keys";
import { Chevron, Listbox, type MenuOption } from "./select";

type Input = ComponentRef<typeof TextInput>;

const keyboards = {
  text: "default",
  unit: "default",
  decimal: "decimal-pad",
  number: "number-pad",
  email: "email-address",
} as const;

export interface FieldProps {
  readonly label: string;
  readonly labelPosition?: "above" | "border" | "hidden";
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly multiline?: boolean;
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly keyboard?: keyof typeof keyboards;
  readonly autoFocus?: boolean;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  readonly onSubmit?: () => void;
  /** Marks a searchable dropdown: a trailing chevron and the whole text selected on focus. */
  readonly dropdown?: boolean;
  /**
   * Makes the field a combobox. The caller filters the options. They float under the field
   * while it has focus; picking one runs its onPress and hides them until the text changes.
   */
  readonly suggestions?: () => readonly MenuOption[];
}

interface ComboboxInput {
  readonly suggestions: FieldProps["suggestions"];
  readonly onChangeText: (value: string) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
}

type SetCombobox = Dispatch<SetStateAction<ComboboxState>>;

/** The field's list state and the handlers its input and list use. */
function useCombobox(callbacks: ComboboxInput, input: RefObject<Input | null>) {
  const list = useId();
  const [state, setState] = useState<ComboboxState>(restingCombobox);
  const guard = usePressGuard(input);
  const options = state.focused ? (callbacks.suggestions?.() ?? noOptions) : noOptions;
  const count = options.length;
  const pick = picker(setState, options);
  return {
    list,
    options,
    ...comboboxView({ state, count }),
    hide: () => setState(hideCombobox),
    reopen: () => setState(showCombobox(-1)),
    pick,
    press: guard.press,
    release: guard.release,
    onKeyPress: keyHandler({ state, count, setState, pick }),
    ...inputHandlers({ callbacks, setState, guard }),
  };
}

/**
 * A press on the list blurs a web input before the option sees it. While a pointer is down on
 * the list the blur is ignored, and focus returns to the input when it lifts.
 */
function usePressGuard(input: RefObject<Input | null>) {
  const pressing = useRef<boolean>(false);
  return {
    pressing,
    press: () => {
      pressing.current = true;
    },
    release: () => {
      pressing.current = false;
      refocus(input);
    },
  };
}

function refocus(input: RefObject<Input | null>) {
  if (input.current?.isFocused() === false) input.current.focus();
}

/** Picking can open a sheet, so focus is left where the option's action puts it. */
function picker(setState: SetCombobox, options: readonly MenuOption[]) {
  return (index: number) => {
    setState(hideCombobox);
    options[index]?.onPress();
  };
}

function keyHandler(input: {
  readonly state: ComboboxState;
  readonly count: number;
  readonly setState: SetCombobox;
  readonly pick: (index: number) => void;
}) {
  return (event: TextInputKeyPressEvent) => {
    const step = comboboxKey({
      key: event.nativeEvent.key,
      state: input.state,
      count: input.count,
    });
    input.setState(step.next);
    if (step.consumed) event.preventDefault();
    if (step.pick !== undefined) input.pick(step.pick);
  };
}

function inputHandlers({
  callbacks,
  setState,
  guard,
}: {
  readonly callbacks: ComboboxInput;
  readonly setState: SetCombobox;
  readonly guard: ReturnType<typeof usePressGuard>;
}) {
  return {
    onChangeText: (value: string) => {
      setState(showCombobox(-1));
      callbacks.onChangeText(value);
    },
    onFocus: () => {
      setState(focusCombobox(true));
      callbacks.onFocus();
    },
    onBlur: () => {
      if (guard.pressing.current) return;
      setState(focusCombobox(false));
      callbacks.onBlur();
    },
  };
}

type Combobox = ReturnType<typeof useCombobox>;

/** The ARIA combobox attributes a field carries only while it offers suggestions. */
const comboboxProps = (box: Combobox) => ({
  role: "combobox" as const,
  "aria-autocomplete": "list" as const,
  "aria-expanded": box.open,
  "aria-controls": box.open ? box.list : undefined,
  "aria-activedescendant":
    box.active >= 0 ? optionId({ list: box.list, index: box.active }) : undefined,
  onKeyPress: box.onKeyPress,
});

function Suggestions(props: {
  readonly box: Combobox;
  readonly input: RefObject<Input | null>;
  readonly label: string;
  readonly options: readonly MenuOption[];
}) {
  const { box } = props;
  return (
    <Floating anchor={props.input} onDismiss={box.hide} open={box.open}>
      {(layout) => (
        <Listbox
          active={box.active}
          id={box.list}
          label={props.label}
          layout={layout}
          onPick={box.pick}
          onPointerDown={box.press}
          onPointerUp={box.release}
          options={props.options}
        />
      )}
    </Floating>
  );
}

const noOptions: readonly MenuOption[] = [];
const nothing = () => undefined;

function FieldInput(
  props: FieldProps & { readonly box: Combobox; readonly input: RefObject<Input | null> },
) {
  const { label, multiline = false, keyboard = "text", dropdown = false, box } = props;
  return (
    <TextInput
      accessibilityLabel={label}
      autoCapitalize={keyboard === "text" ? "sentences" : "none"}
      autoFocus={props.autoFocus ?? false}
      className={cn(
        dropdown && "pr-10",
        multiline ? "min-h-24 max-h-40 py-2" : "min-h-12",
        box.open ? "border-leaf" : "border-muted",
        "rounded-xl border bg-white px-3 text-base text-ink",
      )}
      keyboardType={keyboards[keyboard]}
      maxLength={props.maxLength}
      multiline={multiline}
      textAlignVertical={multiline ? "top" : "auto"}
      onBlur={box.onBlur}
      onChangeText={box.onChangeText}
      onFocus={box.onFocus}
      onSubmitEditing={props.onSubmit}
      placeholder={props.placeholder ?? ""}
      placeholderTextColorClassName="accent-muted"
      ref={props.input}
      selectTextOnFocus={dropdown}
      value={props.value}
      {...(props.suggestions === undefined ? {} : comboboxProps(box))}
    />
  );
}

/**
 * A labelled input. The draft is owned by the screen, so it survives errors. With suggestions it
 * is a combobox whose list floats over the form; a press on the field reopens a dismissed list.
 */
export function Field(props: FieldProps) {
  const { label, suggestions } = props;
  const input = useRef<Input>(null);
  const box = useCombobox(
    {
      suggestions,
      onChangeText: props.onChangeText,
      onFocus: props.onFocus ?? nothing,
      onBlur: props.onBlur ?? nothing,
    },
    input,
  );
  return (
    <View
      className={cn(
        props.multiline !== true && "min-w-0 flex-1",
        props.labelPosition !== "border" && "gap-1.5",
      )}
    >
      {props.labelPosition !== "hidden" && (
        <Text
          pointerEvents="none"
          className={
            props.labelPosition === "border"
              ? "z-10 -mb-2 ml-2 self-start bg-paper px-1 text-xs font-semibold text-muted"
              : "text-sm font-semibold text-ink"
          }
        >
          {label}
        </Text>
      )}
      <View onPointerDown={box.reopen}>
        <FieldInput {...props} box={box} input={input} />
        {props.dropdown === true && <Chevron />}
      </View>
      {suggestions !== undefined && (
        <Suggestions box={box} input={input} label={label} options={box.options} />
      )}
    </View>
  );
}
