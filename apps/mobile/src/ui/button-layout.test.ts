import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { buttonLayout } from "./button-layout";

const css = await Bun.file(`${import.meta.dir}/../../global.css`).text();

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = Arr.map([1, 3, 5], (at) => {
    const channel = Number.parseInt(Str.slice(at, at + 2)(hex), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (light: string, dark: string) =>
  (luminance(light) + 0.05) / (luminance(dark) + 0.05);

describe("button layout", () => {
  test("centered buttons keep their default spacing and full-width text centering", () => {
    const plain = buttonLayout({
      variant: "primary",
      size: "full",
      align: "center",
      hasIcon: false,
    });
    expect(plain.pressable).toContain("justify-center gap-2");
    expect(plain.label).toContain("w-full text-center");
    expect(plain.iconColor).toBe("#1b2019");

    const withIcon = buttonLayout({
      variant: "primary",
      size: "full",
      align: "center",
      hasIcon: true,
    });
    expect(withIcon.pressable).toContain("justify-center gap-2");
    expect(withIcon.label).not.toContain("w-full");
    expect(withIcon.iconColor).toBe("#1b2019");

    const fit = buttonLayout({ variant: "plain", size: "fit", align: "center", hasIcon: false });
    expect(fit.pressable).toContain("justify-center gap-2");
    expect(fit.label).toContain("text-sm font-bold");
    expect(fit.label).not.toContain("w-full");
  });

  test("left-aligned buttons use a 12 px gap and wrap labels without squeezing the icon", () => {
    const full = buttonLayout({ variant: "plain", size: "full", align: "start", hasIcon: true });
    expect(full.pressable).toContain("justify-start gap-3");
    expect(full.label).toContain("min-w-0 flex-1 text-left");
    expect(full.label).toContain("text-leaf");
    expect(full.iconColor).toBe("#14573b");

    const fit = buttonLayout({ variant: "plain", size: "fit", align: "start", hasIcon: true });
    expect(fit.pressable).toContain("justify-start gap-3");
    expect(fit.label).toContain("shrink text-left");
    expect(fit.label).not.toContain("flex-1");
  });

  test("primary actions put near-black ink on the light brand orange at AAA contrast", () => {
    const primary = buttonLayout({
      variant: "primary",
      size: "full",
      align: "center",
      hasIcon: true,
    });
    expect(Str.split(primary.pressable, " ")).toContain("bg-brand-button");
    expect(Str.split(primary.label, " ")).toContain("text-brand-button-ink");
    const token = (name: string) =>
      new RegExp(`--color-${name}: (#[0-9a-f]{6});`, "u").exec(css)?.[1] ?? "";
    expect(token("brand-button")).toBe("#ff962e");
    expect(token("brand-button-ink")).toBe(primary.iconColor);
    expect(contrast(token("brand-button"), primary.iconColor)).toBeGreaterThan(7.6);
  });

  test("every button variant matches its leading icon colour to its label colour", () => {
    expect(
      buttonLayout({ variant: "primary", size: "full", align: "center", hasIcon: true }).iconColor,
    ).toBe("#1b2019");
    expect(
      buttonLayout({ variant: "go", size: "full", align: "center", hasIcon: true }).iconColor,
    ).toBe("white");
    expect(
      buttonLayout({ variant: "plain", size: "full", align: "start", hasIcon: true }).iconColor,
    ).toBe("#14573b");
    expect(
      buttonLayout({ variant: "link", size: "full", align: "start", hasIcon: true }).iconColor,
    ).toBe("#14573b");
    expect(
      buttonLayout({ variant: "danger", size: "full", align: "start", hasIcon: true }).iconColor,
    ).toBe("#953221");
    expect(
      buttonLayout({ variant: "retry", size: "fit", align: "center", hasIcon: true }).iconColor,
    ).toBe("#684314");
  });
});
