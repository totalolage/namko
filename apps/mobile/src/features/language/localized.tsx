import type { ComponentType } from "react";
import { useLocale } from "../../locale";

/**
 * Navigators memoize each screen, so a language change reaches a mounted screen only through
 * its own subscription. Every route wraps its screen in this; local state survives the switch.
 */
export function localized<P extends object>(Screen: ComponentType<P>) {
  function Localized(props: P) {
    useLocale();
    return <Screen {...props} />;
  }
  Localized.displayName = `Localized(${Screen.displayName ?? Screen.name})`;
  return Localized;
}
