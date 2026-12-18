import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { router, usePathname } from "expo-router";
import { type ReactNode, useContext, useEffect, useMemo, useRef } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import type { PendingRequest } from "../../../../../packages/core/src/home";
import { smartLaunchTarget } from "../../../../../packages/core/src/home";
import { t } from "../../locale";
import { Header, Nav, Progress } from "../../ui/layout";
import { hasRail, sectionFor } from "../../ui/navigation";
import { Choice, Section } from "../../ui/rows";
import { Brand, Text } from "../../ui/text";
import { type Directory, members } from "../household/api";
import { createPhotoCache } from "../plan/stored-photo";
import { PhotoCache } from "../plan/use-stored-photo";
import { listView, progress } from "../shopping/list-view";
import { ListRemovals } from "../shopping/removal-toast";
import { api } from "./app-session";
import { loaded, useHousehold, useRequest, useSession } from "./hooks";
import { HouseholdRequests } from "./household-requests";
import { PendingSection } from "./pending-section";
import { SectionPane } from "./section-pane";
import { TabNavigation, useTabMotion } from "./tab-navigation";

function useDirectorySummary(): {
  readonly initials: readonly string[];
  readonly requests: readonly PendingRequest[];
} {
  const snapshot = useSession();
  const { membership } = snapshot.client;
  const [state, run] = useRequest<Directory>();
  const online = !snapshot.client.offline;
  useEffect(() => {
    if (online) run(members(api, membership));
  }, [membership, online, run]);
  const directory = loaded(state);
  if (directory === undefined || directory.me !== membership) {
    return { initials: [], requests: [] };
  }
  return {
    initials: Arr.map(Arr.take(directory.members, 2), (member) =>
      Str.toUpperCase(Str.slice(0, 1)(Str.trim(member.name || member.email))),
    ),
    requests: Arr.map(directory.requests, (request) => ({
      id: request.id,
      name: Str.trim(request.name) || request.email,
    })),
  };
}

/** Smart launch once per membership: open Shopping List only if actively shopping, else Home. */
function useSmartLaunch(path: string) {
  const { list, membership } = useHousehold();
  const pending = useContext(PendingSection);
  const launched = useRef("");
  useEffect(() => {
    if (membership === "" || launched.current === membership) return;
    launched.current = membership;
    if (pending !== "/") return;
    if (path === "/" && smartLaunchTarget({ projection: list, membership }) === "list") {
      router.replace("/list");
    }
  }, [list, membership, path, pending]);
}

function Aside() {
  const { list, membership } = useHousehold();
  const view = listView(membership)(list);
  return (
    <View
      className="shrink-0 border-l border-line bg-aside"
      style={{ width: useWindowDimensions().width * 0.28 }}
    >
      <ScrollView>
        <View className="gap-5.5 p-7">
          {view.empty ? (
            <>
              <View className="min-h-36 items-center justify-center rounded-hero bg-cream">
                <Brand large />
              </View>
              <Text variant="title">{t("Kde začít?", "З чого почати?")}</Text>
              <Section>
                <Choice
                  icon="plus"
                  title={t("Přidat položku", "Додати товар")}
                  onPress={() => router.navigate("/add")}
                />
                <Choice
                  icon="book"
                  title={t("Nový recept", "Новий рецепт")}
                  onPress={() => router.navigate("/recipe-edit")}
                />
                <Choice
                  icon="people"
                  title={t("Pozvat člena", "Запросити члена")}
                  onPress={() => router.navigate("/invite")}
                />
              </Section>
            </>
          ) : (
            <>
              <Text variant="title">{t("Nákup", "Покупки")}</Text>
              <Progress
                label={t(
                  `Koupeno ${view.done} z ${view.total}`,
                  `Куплено ${view.done} з ${view.total}`,
                )}
                value={progress(view)}
              />
              <Section>
                <Choice
                  icon="people"
                  title={t("Domácnost", "Домівка")}
                  onPress={() => router.navigate("/household")}
                />
                <Choice
                  icon="book"
                  title={t("Upravit plán", "Змінити план")}
                  onPress={() => router.navigate("/plan")}
                />
              </Section>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
export function HouseholdPhotos({ children }: { readonly children: ReactNode }) {
  const { membership } = useSession().client;
  const photos = useMemo(() => ({ membership, cache: createPhotoCache() }), [membership]);
  return <PhotoCache.Provider value={photos.cache}>{children}</PhotoCache.Provider>;
}

export function HouseholdShell({ children }: { readonly children: ReactNode }) {
  const { membership } = useSession().client;
  const path = usePathname();
  useSmartLaunch(path);
  const current = sectionFor(path);
  const { width } = useWindowDimensions();
  const rail = hasRail(width);
  const { initials, requests } = useDirectorySummary();
  const motion = useTabMotion({ path, rail });
  const nav = <Nav current={current} rail={rail} onNavigate={motion.select} />;
  return (
    <View className="flex-1 bg-paper">
      <Header
        initials={initials}
        onHome={() => motion.select("/")}
        onHousehold={() => router.navigate("/household")}
      />
      <View className={rail ? "flex-1 flex-row" : "flex-1"}>
        {rail && nav}
        <SectionPane current={current} rail={rail} active={motion.active} reduced={motion.reduced}>
          <HouseholdRequests.Provider value={requests}>
            <TabNavigation.Provider value={motion.select}>
              <ListRemovals key={membership}>{children}</ListRemovals>
            </TabNavigation.Provider>
          </HouseholdRequests.Provider>
        </SectionPane>
        {width >= 1050 && current !== "/" && <Aside />}
        {!rail && nav}
      </View>
    </View>
  );
}
