package net.kalny.namko

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.view.HapticFeedbackConstants
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil

private const val MAX_RUMBLE_MS = 1000L
private const val RAMP_STEP_MS = 20L
// A faint share of the motor range: a hint under the finger, never a buzz.
private const val RAMP_START_AMPLITUDE = 8
private const val RAMP_END_AMPLITUDE = 40
// Primitive scales for ticks: well below the system's default click.
private const val TICK_SCALE = 0.3f
private const val CONFIRM_SCALE = 0.45f
private const val CONFIRM_GAP_MS = 60

/** Segment timings and rising amplitudes that together last exactly [durationMs]. */
internal fun rumbleRamp(durationMs: Long): Pair<LongArray, IntArray> {
  val steps = ((durationMs + RAMP_STEP_MS - 1) / RAMP_STEP_MS).toInt().coerceAtLeast(1)
  val timings = LongArray(steps) { index ->
    if (index < steps - 1) RAMP_STEP_MS else durationMs - RAMP_STEP_MS * (steps - 1)
  }
  val span = RAMP_END_AMPLITUDE - RAMP_START_AMPLITUDE
  val amplitudes = IntArray(steps) { index ->
    RAMP_START_AMPLITUDE + span * index / (steps - 1).coerceAtLeast(1)
  }
  return timings to amplitudes
}

/**
 * Touch haptics for row gestures. Every call is best effort and never throws
 * across the bridge. Rumbles need amplitude control and stay silent without it.
 * Ticks play a scaled-down primitive where the motor supports one and fall back
 * to the view's lightest feedback, so the system touch preference always applies.
 */
class NamkoHapticsModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  // Uptime when the rumble this module started ends; 0 when none is owned.
  private var rumbleEndsAt = 0L

  override fun getName() = "NamkoHaptics"

  @ReactMethod
  fun rumble(durationMs: Double) {
    if (durationMs.isNaN() || durationMs < 1.0) return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val vibrator = vibrator() ?: return
    if (!vibrator.hasAmplitudeControl() || !touchFeedbackEnabled()) return
    val duration = durationMs.toLong().coerceAtMost(MAX_RUMBLE_MS)
    val (timings, amplitudes) = rumbleRamp(duration)
    val effect = VibrationEffect.createWaveform(timings, amplitudes, -1)
    synchronized(this) {
      if (play(vibrator, effect)) rumbleEndsAt = SystemClock.uptimeMillis() + duration
    }
  }

  /** Stops only a rumble this module started that is still playing. */
  @ReactMethod
  fun cancel() {
    synchronized(this) {
      val owned = SystemClock.uptimeMillis() < rumbleEndsAt
      rumbleEndsAt = 0L
      if (owned) runCatching { vibrator()?.cancel() }
    }
  }

  @ReactMethod
  fun tick() {
    if (!softTicks(1)) feedback(HapticFeedbackConstants.CLOCK_TICK)
  }

  @ReactMethod
  fun confirm() {
    if (!softTicks(2)) feedback(HapticFeedbackConstants.CLOCK_TICK)
  }

  // A newer effect replaces the rumble, so cancel() must not cut it short.
  private fun feedback(constant: Int) {
    synchronized(this) { rumbleEndsAt = 0L }
    val view = reactContext.currentActivity?.window?.decorView ?: return
    UiThreadUtil.runOnUiThread { runCatching { view.performHapticFeedback(constant) } }
  }

  /** Plays [count] faint tick primitives, or returns false so the caller falls back. */
  private fun softTicks(count: Int): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val vibrator = vibrator() ?: return false
    if (!vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)) return false
    if (!touchFeedbackEnabled()) return true
    val composition = VibrationEffect.startComposition()
    composition.addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, TICK_SCALE)
    if (count > 1) {
      composition.addPrimitive(
        VibrationEffect.Composition.PRIMITIVE_TICK,
        CONFIRM_SCALE,
        CONFIRM_GAP_MS,
      )
    }
    synchronized(this) {
      rumbleEndsAt = 0L
      return play(vibrator, composition.compose())
    }
  }

  private fun vibrator(): Vibrator? =
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (reactContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)
          ?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        reactContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
    }.getOrNull()?.takeIf { it.hasVibrator() }

  // From Android 13 the touch usage below applies the preference and intensity.
  @Suppress("DEPRECATION")
  private fun touchFeedbackEnabled(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ||
      runCatching {
        Settings.System.getInt(
          reactContext.contentResolver,
          Settings.System.HAPTIC_FEEDBACK_ENABLED,
          1,
        ) != 0
      }.getOrDefault(false)

  @RequiresApi(Build.VERSION_CODES.O)
  @Suppress("DEPRECATION")
  private fun play(vibrator: Vibrator, effect: VibrationEffect): Boolean =
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
      } else {
        vibrator.vibrate(
          effect,
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
      }
    }.isSuccess
}
