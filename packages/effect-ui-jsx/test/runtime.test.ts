import { expect, test } from "bun:test";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { frag, tag } from "../src/runtime";

const Msg = UiSchema.TaggedEnum({ Typed: { text: Schema.String }, Held: {}, Closed: {} });
type Msg = typeof Msg.Type;

const Probe = Html.component({
  name: "Probe",
  model: Schema.Struct({ text: Schema.String, held: Schema.Boolean, open: Schema.Boolean }),
  message: Msg,
}).make({
  init: () => ({ text: "", held: false, open: true }),
  update: {
    Typed: ($, { text }) => $.evolve({ text }),
    Held: ($) => $.evolve({ held: true }),
    Closed: ($) => $.evolve({ open: false }),
  },
  view: (_h, model) =>
    tag<Msg, "main">(
      "main",
      { class: "p-4", "aria-label": "Probe", tabIndex: "-1", "aria-selected": "false" },
      ...frag(
        tag<Msg, "input">("input", {
          "aria-label": "Name",
          value: model.text,
          "on:input": ({ value }) => Msg.Typed({ text: value }),
        }),
        tag<Msg, "button">(
          "button",
          {
            type: "button",
            disabled: model.text === "",
            prevent: ["contextmenu"],
            "on:contextmenu": Msg.Held(),
          },
          model.held ? "Held" : "Hold",
        ),
        tag<Msg, "dialog">(
          "dialog",
          { "aria-label": "Note", modal: model.open, "on:cancel": Msg.Closed() },
          "Hi",
        ),
      ),
    ),
});

test("JSX props become controlled values, flags, attributes and typed handlers", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(Probe, {});
    s.expect(HtmlLocator.role("main", { name: "Probe" })).toHaveAttribute("tabindex", "-1");
    s.expect(HtmlLocator.role("main", { name: "Probe" })).toHaveAttribute("aria-selected", "false");
    s.expect(HtmlLocator.role("button", { name: "Hold" })).toBeDisabled();
    s.type(HtmlLocator.role("textbox", { name: "Name" }), "Ada");
    s.expect(HtmlLocator.role("textbox", { name: "Name" })).toHaveValue("Ada");
    s.expect(HtmlLocator.role("button", { name: "Hold" })).toBeDisabled(false);
    s.fire(HtmlLocator.role("button", { name: "Hold" }), "contextmenu", {
      button: 2,
      x: 0,
      y: 0,
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
      pointerType: "touch",
    });
    expect(s.defaultPrevented).toBe(true);
    s.expect(HtmlLocator.role("button", { name: "Held" })).toExist();
    s.expect(HtmlLocator.role("dialog", { name: "Note" })).toExist();
    s.fire(HtmlLocator.role("dialog", { name: "Note" }), "cancel", { cancelable: true });
    s.expect(HtmlLocator.role("dialog", { name: "Note" })).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runPromise));
