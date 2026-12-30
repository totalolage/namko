import type { ReactNode } from "react";
import { Text as NativeText, ScrollView, useWindowDimensions, View } from "react-native";
import { useFloatingFollow } from "./floating-context";
import { isDesktop, masterWidth } from "./navigation";
import { pageTitleClass, pageTitleType } from "./page-title";
import { Text } from "./text";

/** A titled list on the left and the selected entry's panel on the right. */
export function MasterDetail({
  title,
  list,
  children,
}: {
  readonly title: string;
  readonly list: ReactNode;
  readonly children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  return (
    <View className="flex-1 flex-row gap-4 bg-cream px-4 pt-2 pb-4">
      <View style={{ width: masterWidth(width) }}>
        <ScrollView contentContainerClassName="gap-4 pt-2 pb-4">
          <NativeText
            accessibilityRole="header"
            className={pageTitleClass}
            style={pageTitleType(26)}
          >
            {title}
          </NativeText>
          {list}
        </ScrollView>
      </View>
      <View className="min-w-0 flex-1 overflow-hidden rounded-hero border border-line bg-paper">
        {children}
      </View>
    </View>
  );
}

/** One entry's content in the detail pane. The footer stays in view while the content scrolls. */
export function Panel({
  title,
  subtitle,
  action,
  footer,
  children,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly action?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  const follow = useFloatingFollow();
  const roomy = isDesktop(useWindowDimensions().width);
  return (
    <View className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName={roomy ? "gap-5 p-6" : "gap-4 p-4"}
        keyboardShouldPersistTaps="handled"
        onScroll={() => follow(120)}
        scrollEventThrottle={16}
      >
        <View className="flex-row flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <View className="shrink gap-0.5">
            <Text variant="title">{title}</Text>
            <Text variant="small">{subtitle}</Text>
          </View>
          {action}
        </View>
        {children}
      </ScrollView>
      {footer !== undefined && (
        <View className="flex-row flex-wrap items-center justify-end gap-3 border-t border-line p-4">
          {footer}
        </View>
      )}
    </View>
  );
}
