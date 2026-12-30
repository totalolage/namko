import * as Effect from "effect/Effect";
import {
  type ComponentProps,
  type ComponentRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Platform, Text, TextInput, type TextInputKeyPressEvent, View } from "react-native";
import { fork } from "../runtime/request-intent";
import { cn } from "./cn";
import {
  type ComboboxBlurGuard,
  createBlurGuard,
  listElementById,
  listenWindowRelease,
  type ReleaseSource,
  relatedTargetOf,
} from "./combobox-blur";
import {
  type ComboboxState,
  comboboxKey,
  comboboxView,
  focusCombobox,
  hideCombobox,
  restingCombobox,
  showCombobox,
} from "./combobox-state";
import { FieldFrame, type FieldFrameProps } from "./field-frame";
import { Floating } from "./floating";
import { optionId } from "./listbox-keys";
import { Chevron, Listbox, type MenuOption } from "./select";
import { AndroidSheetShown, fieldFocus } from "./sheet-focus";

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
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly multiline?: boolean;
  readonly maxLength?: number;
  readonly placeholder?: string;
  readonly keyboard?: keyof typeof keyboards;
  readonly autoFocus?: boolean;
  readonly onFocus?: () => void;
  readonly onBlur?: (() => void) | undefined;
  readonly onSubmit?: (() => void) | undefined;
  /** Marks a searchable dropdown: a trailing chevron and the whole text selected on focus. */
  readonly dropdown?: boolean;
  /** The unit of the value, shown at the end of the input. */
  readonly suffix?: string;
  readonly invalid?: boolean;
  readonly surface?: FieldFrameProps["surface"];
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

type InputBlurEvent = Parameters<NonNullable<ComponentProps<typeof TextInput>["onBlur"]>>[0];

/** The field's list state and the handlers its input and list use. */
function useCombobox(callbacks: ComboboxInput) {
  const list = useId();
  const [state, setState] = useState<ComboboxState>(restingCombobox);
  const options = focusedOptions(state.focused, callbacks.suggestions);
  const count = options.length;
  const guard = useBlurGuard(list, () => commitComboboxBlur(setState, callbacks.onBlur));
  const pick = picker({ setState, options, guard });
  return {
    list,
    options,
    focused: state.focused,
    ...comboboxView({ state, count }),
    hide: () => setState(hideCombobox),
    reopen: () => setState(showCombobox(-1)),
    listDown: guard.listDown,
    pick,
    onKeyPress: keyHandler({ state, count, setState, pick }),
    ...inputHandlers({ callbacks, setState, guard }),
  };
}

function focusedOptions(focused: boolean, suggestions: FieldProps["suggestions"]) {
  return focused ? (suggestions?.() ?? noOptions) : noOptions;
}

function commitComboboxBlur(setState: SetCombobox, onBlur: () => void) {
  setState(focusCombobox(false));
  onBlur();
}

function useBlurGuard(list: string, commitBlur: () => void) {
  const latest = useRef(commitBlur);
  latest.current = commitBlur;
  const guard = useRef<ComboboxBlurGuard | undefined>(undefined);
  guard.current ??= createBlurGuard({
    list: () => listElementById({ id: list }),
    commitBlur: () => latest.current(),
    schedule: scheduleBlur,
    listenRelease: (handlers) => listenWindowRelease({ source: webReleaseSource(), handlers }),
  });
  useEffect(() => () => guard.current?.dispose(), []);
  return guard.current;
}

const webReleaseSource = (): ReleaseSource | undefined =>
  Platform.OS === "web" ? globalThis : undefined;

const scheduleBlur = (run: () => void, ms: number) =>
  fork(Effect.sleep(ms).pipe(Effect.andThen(Effect.sync(run))));

/** Picking can open a sheet, so focus is left where the option's action puts it. */
function picker(input: {
  readonly setState: SetCombobox;
  readonly options: readonly MenuOption[];
  readonly guard: ComboboxBlurGuard;
}) {
  return (index: number) => {
    input.guard.pick(() => {
      const option = input.options[index];
      input.setState(option?.keepOpen === true ? showCombobox(-1) : hideCombobox);
      option?.onPress();
    });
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
  readonly guard: ComboboxBlurGuard;
}) {
  return {
    onChangeText: (value: string) => {
      setState(showCombobox(-1));
      callbacks.onChangeText(value);
    },
    onFocus: () => {
      guard.onFocus();
      setState(focusCombobox(true));
      callbacks.onFocus();
    },
    onBlur: (event: InputBlurEvent) => {
      guard.onBlur(relatedTargetOf(event));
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
          onListPointerDown={box.listDown}
          onPick={box.pick}
          preserveFocus
          options={props.options}
        />
      )}
    </Floating>
  );
}

const noOptions: readonly MenuOption[] = [];
const nothing = () => undefined;

function useSheetFocus(focus: ReturnType<typeof fieldFocus>, input: RefObject<Input | null>) {
  useEffect(() => {
    if (focus !== "onShow") return;
    // Give Android a full layout frame to transfer keyboard control to the modal.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => input.current?.focus());
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, input]);
}

function FieldInput(
  props: FieldProps & { readonly box: Combobox; readonly input: RefObject<Input | null> },
) {
  const { label, multiline = false, keyboard = "text", dropdown = false, box, input } = props;
  const focus = fieldFocus({ autoFocus: props.autoFocus, shown: useContext(AndroidSheetShown) });
  useSheetFocus(focus, input);
  return (
    <TextInput
      accessibilityLabel={label}
      autoCapitalize={keyboard === "text" ? "sentences" : "none"}
      autoFocus={focus === "mount"}
      className={cn(
        dropdown && "pr-10",
        props.suffix !== undefined && "pr-14",
        multiline ? "min-h-24 max-h-40 pt-3.5 pb-2" : "min-h-12",
        "rounded-xl px-3 text-base text-ink outline-none",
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
      ref={input}
      selectTextOnFocus={dropdown}
      value={props.value}
      {...(props.invalid === true && { "aria-invalid": true })}
      {...(props.suggestions === undefined ? {} : comboboxProps(box))}
    />
  );
}

function Suffix({ text }: { readonly text: string }) {
  return (
    <View className="absolute inset-y-0 right-3 justify-center" pointerEvents="none">
      <Text className="text-base font-semibold text-muted">{text}</Text>
    </View>
  );
}

/**
 * A labelled input. The draft is owned by the screen, so it survives errors. With suggestions it
 * is a combobox whose list floats over the form; a press on the field reopens a dismissed list.
 */
export function Field(props: FieldProps) {
  const { label, suggestions } = props;
  const input = useRef<Input>(null);
  const box = useCombobox({
    suggestions,
    onChangeText: props.onChangeText,
    onFocus: props.onFocus ?? nothing,
    onBlur: props.onBlur ?? nothing,
  });
  return (
    <FieldFrame
      active={box.open || box.focused}
      className={props.multiline !== true ? "min-w-0 flex-1" : undefined}
      invalid={props.invalid === true}
      label={label}
      surface={props.surface}
    >
      <View onPointerDown={box.reopen}>
        <FieldInput {...props} box={box} input={input} />
        {props.dropdown === true && <Chevron />}
        {props.suffix !== undefined && <Suffix text={props.suffix} />}
      </View>
      {suggestions !== undefined && (
        <Suggestions box={box} input={input} label={label} options={box.options} />
      )}
    </FieldFrame>
  );
}
