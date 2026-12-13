import type { View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import * as Record from "effect/Record";

type Child = View.Input<never>;
type Attributes = Partial<Readonly<Record<"class", string>>>;

export const frag = (...children: readonly Child[]) => children;

export const comp =
  <P>(component: (props: P) => Child) =>
  (props: P) =>
    component(props);

export function tag(
  name: "a",
  props: Attributes & { href: string },
  ...children: readonly Child[]
): View.Content<never>;
export function tag(
  name: Exclude<Html.ContainerTag, "a">,
  props: Attributes | null,
  ...children: readonly Child[]
): View.Content<never>;
export function tag(
  name: Html.ContainerTag,
  props: Readonly<Record<string, string>> | null,
  ...children: readonly Child[]
): View.Content<never> {
  let element = new Html.Element<never>(name).children(...children);
  for (const [key, value] of Record.toEntries(props ?? {})) {
    element = element.attr(key, value);
  }
  return element;
}
