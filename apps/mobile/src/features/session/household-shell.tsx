import { router, usePathname } from "expo-router";
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { t } from "../../locale";
import { Header, Nav, Progress } from "../../ui/layout";
import { hasRail, sectionFor } from "../../ui/navigation";
import { Choice, Section } from "../../ui/rows";
import { Brand, Text } from "../../ui/text";
import { type Directory, members } from "../household/api";
import { Picks, useCookbookPicks } from "../plan/picks";
import { createPhotoCache } from "../plan/stored-photo";
import { PhotoCache } from "../plan/use-stored-photo";
import { listView, progress, progressCount } from "../shopping/list-view";
import { PurchaseFeedback } from "../shopping/purchase-feedback";
import { ListRemovals } from "../shopping/removal-toast";
import { api } from "./app-session";
import { loaded, Projection, useHousehold, useProjection, useRequest, useSession } from "./hooks";
import {
  directoryOwner,
  HouseholdRequests,
  retainDirectory,
  shouldFetchDirectory,
  smartLaunchRoute,
  summarizeDirectory,
} from "./household-requests";
import { PendingSection } from "./pending-section";
import { SectionPane } from "./section-pane";
import { TabNavigation, useTabMotion } from "./tab-navigation";

function useDirectorySummary(path: string) {
  const { membership, offline } = useSession().client;
  const [state, run] = useRequest<Directory>();
  const online = !offline;
  const onHome = path === "/";
  const directory = useRetainedDirectory(loaded(state), membership);
  const loadedFor = useRef("");
  loadedFor.current = directoryOwner(directory);
  const refresh = useCallback(() => {
    if (online && membership !== "") run(members(api, membership));
  }, [membership, online, run]);
  useEffect(() => {
    if (shouldFetchDirectory({ online, onHome, membership, loadedFor: loadedFor.current })) {
      refresh();
    }
  }, [membership, online, onHome, refresh]);
  return { ...summarizeDirectory({ directory, membership }), refresh };
}

function useRetainedDirectory(current: Directory | undefined, membership: string) {
  const [cached, setCached] = useState<Directory | undefined>(undefined);
  useEffect(() => {
    setCached((previous) => retainDirectory({ previous, next: current, membership }));
  }, [current, membership]);
  return retainDirectory({ previous: cached, next: current, membership });
}

/** Smart launch once per membership: open Shopping List only if actively shopping, else Home. */
function useSmartLaunch(path: string) {
  const { list, membership } = useHousehold();
  const pending = useContext(PendingSection);
  const launched = useRef("");
  useEffect(() => {
    if (membership === "" || launched.current === membership) return;
    const next = smartLaunchRoute({
      path,
      pending,
      membership,
      launched: launched.current,
      projection: list,
    });
    launched.current = membership;
    if (next !== null) router.replace(next);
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
                text={progressCount(view)}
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
                  title={t("Kuchařka", "Рецепти")}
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
function CookbookPicks({ children }: { readonly children: ReactNode }) {
  const value = useCookbookPicks();
  return <Picks value={value}>{children}</Picks>;
}

export function HouseholdPhotos({ children }: { readonly children: ReactNode }) {
  const { membership } = useSession().client;
  const photos = useMemo(() => ({ membership, cache: createPhotoCache() }), [membership]);
  return <PhotoCache.Provider value={photos.cache}>{children}</PhotoCache.Provider>;
}

export function HouseholdShell({ children }: { readonly children: ReactNode }) {
  const projection = useProjection();
  return (
    <Projection value={projection}>
      <Shell>{children}</Shell>
    </Projection>
  );
}

function Shell({ children }: { readonly children: ReactNode }) {
  const { membership } = useSession().client;
  const path = usePathname();
  useSmartLaunch(path);
  const current = sectionFor(path);
  const { width } = useWindowDimensions();
  const rail = hasRail(width);
  const { initials, requests, refresh } = useDirectorySummary(path);
  const requestsValue = useMemo(() => ({ requests, refresh }), [requests, refresh]);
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
          <HouseholdRequests.Provider value={requestsValue}>
            <TabNavigation.Provider value={motion.select}>
              <CookbookPicks key={membership}>
                <ListRemovals>
                  <PurchaseFeedback>{children}</PurchaseFeedback>
                </ListRemovals>
              </CookbookPicks>
            </TabNavigation.Provider>
          </HouseholdRequests.Provider>
        </SectionPane>
        {width >= 1050 && current !== "/" && <Aside />}
        {!rail && nav}
      </View>
    </View>
  );
}
