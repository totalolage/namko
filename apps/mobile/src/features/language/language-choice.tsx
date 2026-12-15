import * as Arr from "effect/Array";
import { Pressable, Text, View } from "react-native";
import { languages, languageTag } from "../../../../../packages/core/src/locale";
import { useLocale } from "../../locale";
import { cn } from "../../ui/cn";
import { localeStore } from "./locale-store";
import { chooseLocale } from "./preference";

const choose = chooseLocale(localeStore);

export function LanguageChoice() {
  const selected = useLocale();
  return (
    <View
      accessibilityLabel="Jazyk · Мова"
      accessibilityRole="radiogroup"
      className="flex-row flex-wrap gap-2"
    >
      {Arr.map(languages, ([language, name]) => {
        const checked = language === selected;
        return (
          <Pressable
            key={language}
            accessibilityRole="radio"
            accessibilityLanguage={languageTag(language)}
            accessibilityState={{ checked }}
            aria-checked={checked}
            onPress={() => choose(language)}
            className={cn(
              checked ? "border-leaf bg-sage" : "border-outline bg-white",
              "min-h-11 min-w-32 grow items-center justify-center rounded-control border px-3.5 py-2",
            )}
          >
            <Text
              className={cn(
                checked ? "font-bold text-leaf" : "font-semibold text-ink",
                "text-base",
              )}
            >
              {name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
