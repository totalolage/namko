import type { Component, Mount, View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import * as Arr from "effect/Array";

type Child<M> = View.Input<M>;
type Tag = Html.ContainerTag | Html.VoidTag;
type Handler<M, P> = M | ((payload: P) => M | undefined);

const events = [
  "click",
  "dblclick",
  "contextmenu",
  "pointerdown",
  "keydown",
  "keyup",
  "focus",
  "blur",
  "focusout",
  "scroll",
  "dragstart",
  "dragend",
  "dragover",
  "drop",
  "toggle",
  "input",
  "change",
  "submit",
  "reset",
  "close",
  "cancel",
  "load",
  "error",
] as const;
type EventName = (typeof events)[number];

// `on:<event>` maps to Element.on, typed by the tag's own event payloads.
type Payload<K extends string, E extends EventName> = Html.EventsOf<K>[E & keyof Html.EventsOf<K>];
type Handlers<M, K extends string> = {
  readonly [E in EventName as `on:${E}`]?: Handler<M, Payload<K, E>> | undefined;
};

const attributes = [
  "id",
  "type",
  "name",
  "href",
  "role",
  "title",
  "lang",
  "alt",
  "src",
  "for",
  "min",
  "max",
  "step",
  "placeholder",
  "inputmode",
  "autocomplete",
  "enterkeyhint",
  "pattern",
  "accept",
  "list",
  "form",
  "method",
  "action",
  "target",
  "rel",
  "tabindex",
  "datetime",
  "loading",
  "download",
  "spellcheck",
  "maxlength",
  "closedby",
  "popovertarget",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-activedescendant",
  "aria-autocomplete",
  "aria-busy",
  "aria-haspopup",
  "aria-current",
  "aria-checked",
  "aria-pressed",
  "aria-selected",
  "aria-expanded",
  "aria-controls",
  "aria-hidden",
  "aria-invalid",
  "aria-live",
  "data-testid",
] as const;
type Attributes = { readonly [N in (typeof attributes)[number]]?: string | undefined };

const flags = ["disabled", "hidden", "required", "autofocus", "multiple"] as const;
type Flags = { readonly [N in (typeof flags)[number]]?: boolean | undefined };

interface Controls<M, K extends string, N> {
  readonly class?: string | false | null | undefined;
  readonly key?: string | undefined;
  readonly tabIndex?: string | undefined;
  // Events whose default the host cancels when the handler produces a message.
  readonly prevent?: ReadonlyArray<EventName> | undefined;
  readonly value?: K extends "input" | "textarea" | "select" ? string | undefined : never;
  readonly checked?: K extends "input" ? boolean | undefined : never;
  readonly selected?: K extends "option" ? boolean | undefined : never;
  readonly open?: K extends "details" | "dialog" ? boolean | undefined : never;
  readonly modal?: K extends "dialog" ? boolean | undefined : never;
  // Work with the committed node, such as scrolling it into view; it may report messages.
  readonly mount?: Mount.Issued<M | Component.Noop, never, N, never> | undefined;
}

export type Props<M, K extends string, N = unknown> = Attributes &
  Flags &
  Controls<M, K, N> &
  Handlers<M, K>;

// A handler for any payload fits `never`, so every tag's typed handlers share one builder.
// N is the committed host node a mount works with, as the mount itself declares it.
type Builder<M, N> = Html.Element<M, never, Readonly<Record<string, never>>, N>;

const withHandlers = <M, K extends string, N>(element: Builder<M, N>, props: Props<M, K, N>) =>
  Arr.reduce(events, element, (current, event) => {
    const handler = props[`on:${event}`];
    if (handler === undefined) return current;
    const prevent = props.prevent?.includes(event) === true;
    return current.on(event, handler, prevent ? { preventDefault: true } : undefined);
  });

const withAttributes = <M, K extends string, N>(element: Builder<M, N>, props: Props<M, K, N>) => {
  const named = Arr.reduce(attributes, element, (current, name) =>
    current.attr(name, name === "tabindex" ? (props.tabIndex ?? props.tabindex) : props[name]),
  );
  return Arr.reduce(flags, named, (current, flag) => {
    const value = props[flag];
    return value === undefined ? current : current.attr(flag, value ? "" : undefined);
  });
};

const withField = <M, K extends string, N>(element: Builder<M, N>, props: Props<M, K, N>) => {
  let current = element;
  if (props.key !== undefined) current = current.key(props.key);
  if (props.class !== undefined) current = current.class(props.class);
  if (props.value !== undefined) current = current.prop("value", props.value);
  if (props.checked !== undefined) current = current.prop("checked", props.checked);
  if (props.selected !== undefined) current = current.prop("selected", props.selected);
  return current;
};

const withControls = <M, K extends string, N>(element: Builder<M, N>, props: Props<M, K, N>) => {
  let current = withField(element, props);
  if (props.open !== undefined) current = current.prop("open", props.open);
  if (props.modal !== undefined) current = current.prop("open", props.modal ? "modal" : false);
  if (props.mount !== undefined) current = current.onMount(props.mount);
  return current;
};

export const frag = <M>(...children: ReadonlyArray<Child<M>>) => children;

export const comp =
  <P, R>(component: (props: P) => R) =>
  (props: P) =>
    component(props);

export const tag = <M = never, const K extends Tag = Tag, N = unknown>(
  name: K,
  props: Props<M, K, N> | null,
  ...children: ReadonlyArray<Child<M>>
): View.Content<M> => {
  const element: Builder<M, N> = new Html.Element(name);
  const built =
    props === null
      ? element
      : withControls(withAttributes(withHandlers(element, props), props), props);
  return children.length === 0 ? built : built.children(...children);
};
