import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { router, usePathname } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { Header, Nav, Progress } from "../../ui/layout";
import { Choice, Section } from "../../ui/rows";
import { Brand, Text } from "../../ui/text";
import { type Directory, members } from "../household/api";
import { listView, progress } from "../shopping/list-view";
import { api } from "./app-session";
import { loaded, useHousehold, useRequest } from "./hooks";

function useInitials() {
  const { membership, snapshot } = useHousehold();
  const [state, run] = useRequest<Directory>();
  const online = !snapshot.client.offline;
  useEffect(() => {
    if (online) run(members(api, membership));
  }, [membership, online, run]);
  const directory = loaded(state);
  if (directory === undefined || directory.me !== membership) return [];
  return Arr.map(Arr.take(directory.members, 2), (member) =>
    Str.toUpperCase(Str.slice(0, 1)(Str.trim(member.name || member.email))),
  );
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
              <Text variant="title">Kde začít?</Text>
              <Section>
                <Choice
                  icon="plus"
                  title="Přidat položku"
                  onPress={() => router.navigate("/add")}
                />
                <Choice
                  icon="plan"
                  title="Nový recept"
                  onPress={() => router.navigate("/recipe-edit")}
                />
                <Choice
                  icon="people"
                  title="Pozvat člena"
                  onPress={() => router.navigate("/invite")}
                />
              </Section>
            </>
          ) : (
            <>
              <Text variant="title">Nákup</Text>
              <Progress label={`Koupeno ${view.done} z ${view.total}`} value={progress(view)} />
              <Section>
                <Choice
                  icon="people"
                  title="Domácnost"
                  onPress={() => router.navigate("/household")}
                />
                <Choice
                  icon="plan"
                  title="Upravit plán"
                  onPress={() => router.navigate("/meals")}
                />
                <Choice
                  icon="stock"
                  title="Synchronizace"
                  onPress={() => router.navigate("/sync")}
                />
              </Section>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
const sections = new Map([
  ...Arr.map(
    ["/recipe", "/recipe-edit", "/meals", "/review", "/kitchen"],
    (path) => [path, "/plan"] as const,
  ),
  ...Arr.map(["/history", "/merge"], (path) => [path, "/restock"] as const),
  ...Arr.map(["/request", "/invite", "/remove"], (path) => [path, "/household"] as const),
  ...Arr.map(
    ["/add", "/item", "/buy", "/custom", "/finish", "/conflict"],
    (path) => [path, "/"] as const,
  ),
  ["/batch", "/cooking"] as const,
]);
export function HouseholdShell({ children }: { readonly children: ReactNode }) {
  const path = usePathname();
  const current = sections.get(path) ?? path;
  const { width } = useWindowDimensions();
  const rail = width >= 700;
  const initials = useInitials();
  const nav = <Nav current={current} rail={rail} onNavigate={(key) => router.navigate(key)} />;
  return (
    <View className="flex-1 bg-paper">
      <Header
        initials={initials}
        onHome={() => router.navigate("/")}
        onHousehold={() => router.navigate("/household")}
      />
      <View className={rail ? "flex-1 flex-row" : "flex-1"}>
        {rail && nav}
        <View className="min-h-0 flex-1">{children}</View>
        {width >= 1050 && <Aside />}
        {!rail && nav}
      </View>
    </View>
  );
}
