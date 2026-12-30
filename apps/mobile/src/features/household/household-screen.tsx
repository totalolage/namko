import * as Arr from "effect/Array";
import { router } from "expo-router";
import { type ComponentType, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { unitSuggestions } from "../../../../../packages/core/src/unit-catalog";
import { t } from "../../locale";
import { Divider, Group, MasterRow, NavRow, PendingCard, RowCard } from "../../ui/cards";
import { Page } from "../../ui/layout";
import { hasRail } from "../../ui/navigation";
import { MasterDetail } from "../../ui/panel";
import { Text } from "../../ui/text";
import { AiSettingsPanel } from "../enrichment/ai-settings-panel";
import { useAiSettings } from "../enrichment/ai-settings-state";
import { useHousehold } from "../session/hooks";
import { useHouseholdDirectory } from "../session/household-requests";
import { UnitsPanel } from "../units/units-screens";
import { householdSpokes, requestBanner, type Spoke, type SpokeKey } from "./hub";
import { MembersPanel } from "./members-panel";
import { SessionSettingsPanel } from "./session-settings-panel";

const panels = {
  members: MembersPanel,
  units: UnitsPanel,
  shopping: SessionSettingsPanel,
  ai: AiSettingsPanel,
} satisfies Record<SpokeKey, ComponentType>;

const title = () => t("Domácnost", "Домівка");
const sharedLabel = () => t("Společné pro domácnost", "Спільне для всієї домівки");

function useHub() {
  const { list, snapshot } = useHousehold();
  const { directory, state, requests } = useHouseholdDirectory();
  const ai = useAiSettings();
  return {
    offline: snapshot.client.offline,
    banner: requestBanner({ requests, state }),
    spokes: householdSpokes({
      directory,
      directoryState: state,
      suggestions: unitSuggestions(list.units),
      settings: list.settings,
      ai: ai.data,
      aiState: ai.state,
    }),
  };
}

/** The household's shared settings: a hub of links on phones, a list beside its panel elsewhere. */
export function HouseholdScreen() {
  const hub = useHub();
  return hasRail(useWindowDimensions().width) ? (
    <HouseholdDesk spokes={hub.spokes} />
  ) : (
    <HouseholdHub {...hub} />
  );
}

function HouseholdHub({ banner, offline, spokes }: ReturnType<typeof useHub>) {
  return (
    <Page title={title()}>
      {banner !== undefined && (
        <PendingCard
          detail={banner.detail}
          icon="people"
          onPress={() => router.push(banner.destination)}
          title={banner.title}
        />
      )}
      <Group label={sharedLabel()}>
        <RowCard>
          {Arr.map(spokes, ({ key, route, ...row }, index) => (
            <View key={key}>
              {index > 0 && <Divider />}
              <NavRow {...row} onPress={() => router.push(route)} />
            </View>
          ))}
        </RowCard>
      </Group>
      {offline && (
        <Text variant="small">
          {t(
            "Jednotky a automatické nákupy fungují i bez připojení. Členové a AI vyžadují připojení k serveru.",
            "Одиниці та автоматичні покупки працюють офлайн. Керування учасниками та AI потребують підключення.",
          )}
        </Text>
      )}
    </Page>
  );
}

function HouseholdDesk({ spokes }: { readonly spokes: readonly Spoke[] }) {
  const [selected, setSelected] = useState<SpokeKey>("members");
  const Detail = panels[selected];
  return (
    <MasterDetail
      list={
        <Group label={sharedLabel()}>
          <View className="gap-1.5">
            {Arr.map(spokes, ({ key, route: _route, ...row }) => (
              <MasterRow
                {...row}
                key={key}
                onPress={() => setSelected(key)}
                selected={key === selected}
              />
            ))}
          </View>
        </Group>
      }
      title={title()}
    >
      <Detail />
    </MasterDetail>
  );
}
