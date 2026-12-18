import type { ComponentRef, Ref } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, type SymbolName } from "./art";
import {
  type ButtonAlign,
  type ButtonSize,
  type ButtonVariant,
  buttonLayout,
} from "./button-layout";

export interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly align?: ButtonAlign;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly accessibilityLabel?: string;
  /** A leading icon, drawn in the label's colour. */
  readonly icon?: SymbolName;
  readonly buttonRef?: Ref<ComponentRef<typeof Pressable>> | undefined;
}

/** A labelled action. Disabled actions stay visible and announce their state. */
export function Button({
  label,
  onPress,
  variant = "primary",
  size = "full",
  align = "center",
  disabled = false,
  selected,
  accessibilityLabel,
  icon,
  buttonRef,
}: ButtonProps) {
  const layout = buttonLayout({ variant, size, align, hasIcon: icon !== undefined });
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      aria-selected={selected}
      disabled={disabled}
      onPress={onPress}
      className={layout.pressable}
    >
      {icon !== undefined && (
        <View className="shrink-0">
          <Icon name={icon} color={layout.iconColor} />
        </View>
      )}
      <Text className={layout.label}>{label}</Text>
    </Pressable>
  );
}
