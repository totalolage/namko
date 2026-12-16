import { describe, expect, test } from "bun:test";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { expo } from "../app.json" with { type: "json" };
import { registerUpdatePackage } from "../plugins/with-android-apk-updater.cjs";
import {
  hapticsSources,
  MODULE_NAME,
  PERMISSIONS,
  registerHapticsPackage,
} from "../plugins/with-android-haptics.cjs";

const mainApplication = `class MainApplication : Application(), ReactApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(applicationContext, PackageList(this).packages.apply {
      // add(MyReactNativePackage())
    })
  }
}`;

const moduleSource = () => hapticsSources()["NamkoHapticsModule.kt"];

describe("with-android-haptics", () => {
  test("is registered for the Namko Android package", () => {
    expect(expo.plugins).toContain("./plugins/with-android-haptics.cjs");
    expect(expo.android.package).toBe("net.kalny.namko");
    expect(PERMISSIONS).toEqual(["android.permission.VIBRATE"]);
  });

  test("registers the haptics package once beside the update package", () => {
    const both = registerHapticsPackage(registerUpdatePackage(mainApplication));
    expect(both).toContain("add(NamkoHapticsPackage())");
    expect(both).toContain("add(NamkoUpdatePackage())");
    expect(registerHapticsPackage(both)).toBe(both);
    expect(() => registerHapticsPackage("class MainApplication")).toThrow();
  });

  test("native sources expose the bridge methods under the module name", () => {
    const sources = hapticsSources();
    expect(Arr.sort(Record.keys(sources), Order.String)).toEqual([
      "NamkoHapticsModule.kt",
      "NamkoHapticsPackage.kt",
    ]);
    expect(sources["NamkoHapticsPackage.kt"]).toContain("listOf(NamkoHapticsModule(reactContext))");
    const source = moduleSource();
    expect(source).toContain(`override fun getName() = "${MODULE_NAME}"`);
    for (const method of [
      "fun rumble(durationMs: Double)",
      "fun cancel()",
      "fun tick()",
      "fun confirm()",
    ]) {
      expect(source).toContain(`@ReactMethod\n  ${method}`);
    }
    for (const content of Record.values(sources)) {
      expect(Str.startsWith("package net.kalny.namko\n")(content)).toBe(true);
    }
  });

  test("rumbles gently, only with amplitude control and touch feedback on", () => {
    const source = moduleSource();
    for (const guard of [
      "if (!vibrator.hasAmplitudeControl() || !touchFeedbackEnabled()) return",
      "VibrationEffect.createWaveform(timings, amplitudes, -1)",
      "VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH)",
      "Settings.System.HAPTIC_FEEDBACK_ENABLED",
      "private const val RAMP_START_AMPLITUDE = 8",
      "private const val RAMP_END_AMPLITUDE = 40",
    ]) {
      expect(source).toContain(guard);
    }
    // No full-strength or default-amplitude fallback.
    expect(source).not.toContain("DEFAULT_AMPLITUDE");
    expect(source).not.toContain("createOneShot");
    expect(source).not.toContain("255");
  });

  test("ticks with faint primitives and falls back to the lightest view feedback", () => {
    const source = moduleSource();
    for (const part of [
      "private const val TICK_SCALE = 0.3f",
      "private const val CONFIRM_SCALE = 0.45f",
      "vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)",
      "if (!touchFeedbackEnabled()) return true",
      "if (!softTicks(1)) feedback(HapticFeedbackConstants.CLOCK_TICK)",
      "if (!softTicks(2)) feedback(HapticFeedbackConstants.CLOCK_TICK)",
    ]) {
      expect(source).toContain(part);
    }
    // No stronger system click for ticks or confirmations.
    for (const strong of ["CONTEXT_CLICK", "KEYBOARD_TAP", "HapticFeedbackConstants.CONFIRM"]) {
      expect(source).not.toContain(strong);
    }
  });

  test("cancels only a rumble it still owns", () => {
    const source = moduleSource();
    expect(source).toContain("val owned = SystemClock.uptimeMillis() < rumbleEndsAt");
    expect(source).toContain("if (owned) runCatching { vibrator()?.cancel() }");
    expect(source).toContain("synchronized(this) { rumbleEndsAt = 0L }");
    expect(source).toContain("view.performHapticFeedback(constant)");
    expect(source).not.toContain("FLAG_IGNORE_GLOBAL_SETTING");
  });
});
