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
import { hasRail, sectionFor, showsAside } from "../../ui/navigation";
import { Choice, Section } from "../../ui/rows";
import { Brand, Text } from "../../ui/text";
import { AiSettingsProvider } from "../enrichment/ai-settings-provider";
import { type Directory, members } from "../household/api";
import { Picks, useCookbookPicks } from "../plan/picks";
import { createPhotoCache } from "../plan/stored-photo";
import { PhotoCache } from "../plan/use-stored-photo";
import { listView, progress, progressCount } from "../shopping/list-view";
import { PurchaseFeedback } from "../shopping/purchase-feedback";
import { ListRemovals } from "../shopping/removal-toast";
import { AccountMenu } from "./account-menu";
import { api } from "./app-session";
import {
  loaded,
  Projection,
  useHousehold,
  useProjection,
  useRequest,
  useRetry,
  useSession,
} from "./hooks";
import {
  directoryOwner,
  directoryScreen,
  directoryView,
  HouseholdDirectory,
  type HouseholdDirectoryValue,
  retainDirectory,
  shouldFetchDirectory,
  smartLaunchRoute,
} from "./household-requests";
import { PendingSection } from "./pending-section";
import { SectionPane } from "./section-pane";
import { TabNavigation, useTabMotion } from "./tab-navigation";

function useDirectoryRequest(membership: string) {
  const [state, run] = useRequest<Directory>();
  const directory = useRetainedDirectory(loaded(state), membership);
  const load = useCallback(() => {
    if (membership !== "") run(members(api, membership));
  }, [membership, run]);
  return { directory, status: state._tag, load };
}

function useDirectoryLoad(path: string): HouseholdDirectoryValue {
  const { membership, offline } = useSession().client;
  const { directory, status, load } = useDirectoryRequest(membership);
  const refresh = useCallback(() => {
    if (!offline) load();
  }, [offline, load]);
  const retry = useRetry(load);
  useDirectoryArrival({ screen: directoryScreen(path), offline, membership, directory, refresh });
  return useMemo(
    () => ({ ...directoryView({ directory, offline, status }), refresh, retry }),
    [directory, offline, status, refresh, retry],
  );
}

function useDirectoryArrival({
  screen,
  offline,
  membership,
  directory,
  refresh,
}: {
  readonly screen: string;
  readonly offline: boolean;
  readonly membership: string;
  readonly directory: Directory | undefined;
  readonly refresh: () => void;
}) {
  const loadedFor = useRef("");
  loadedFor.current = directoryOwner(directory);
  useEffect(() => {
    const online = !offline;
    if (shouldFetchDirectory({ online, screen, membership, loadedFor: loadedFor.current })) {
      refresh();
    }
  }, [membership, offline, screen, refresh]);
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
                  title={t("Pozvat člena", "Запросити учасника")}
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
  const { membership, offline } = useSession().client;
  const path = usePathname();
  useSmartLaunch(path);
  const current = sectionFor(path);
  const { width } = useWindowDimensions();
  const rail = hasRail(width);
  const directory = useDirectoryLoad(path);
  const [menuTop, setMenuTop] = useState<number | undefined>(undefined);
  const motion = useTabMotion({ path, rail });
  const nav = <Nav current={current} rail={rail} onNavigate={motion.select} />;
  return (
    <View className="flex-1 bg-paper">
      <Header
        menuOpen={menuTop !== undefined}
        onHome={() => motion.select("/")}
        onMenu={setMenuTop}
      />
      {menuTop !== undefined && (
        <AccountMenu
          directory={directory.directory}
          offline={offline}
          onClose={() => setMenuTop(undefined)}
          top={menuTop}
        />
      )}
      <View className={rail ? "flex-1 flex-row" : "flex-1"}>
        {rail && nav}
        <SectionPane current={current} rail={rail} active={motion.active} reduced={motion.reduced}>
          <HouseholdDirectory.Provider value={directory}>
            <TabNavigation.Provider value={motion.select}>
              <CookbookPicks key={membership}>
                <AiSettingsProvider path={path}>
                  <ListRemovals>
                    <PurchaseFeedback>{children}</PurchaseFeedback>
                  </ListRemovals>
                </AiSettingsProvider>
              </CookbookPicks>
            </TabNavigation.Provider>
          </HouseholdDirectory.Provider>
        </SectionPane>
        {showsAside({ width, current }) && <Aside />}
        {!rail && nav}
      </View>
    </View>
  );
}
