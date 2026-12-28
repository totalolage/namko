import { describe, expect, test } from "bun:test";
import { buttonLayout } from "./button-layout";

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
    expect(plain.iconColor).toBe("#222820");

    const withIcon = buttonLayout({
      variant: "primary",
      size: "full",
      align: "center",
      hasIcon: true,
    });
    expect(withIcon.pressable).toContain("justify-center gap-2");
    expect(withIcon.label).not.toContain("w-full");
    expect(withIcon.iconColor).toBe("#222820");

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

  test("every button variant matches its leading icon colour to its label colour", () => {
    expect(
      buttonLayout({ variant: "primary", size: "full", align: "center", hasIcon: true }).iconColor,
    ).toBe("#222820");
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
  });
});
