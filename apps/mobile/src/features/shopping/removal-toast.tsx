import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { t } from "../../locale";
import { fork } from "../../runtime/request-intent";
import { cn } from "../../ui/cn";
import { tactile } from "../../ui/haptics";
import { hasRail } from "../../ui/navigation";
import type { List, Row } from "../core";
import { host } from "../session/app-session";
import { useHousehold, useSend } from "../session/hooks";
import { removeIntent } from "./draft";
import { rowKey } from "./list-view";
import { canRestore, type Removal, restoreIntent, showRemoval, withoutRemoval } from "./removal";
import { Remove } from "./use-remove";

function Toast({
  removal,
  list,
  dismiss,
}: {
  readonly removal: Removal;
  readonly list: List;
  readonly dismiss: (entry: Removal) => void;
}) {
  const { width } = useWindowDimensions();
  const send = useSend();
  useEffect(
    () => fork(Effect.sleep("5 seconds").pipe(Effect.map(() => dismiss(removal)))),
    [dismiss, removal],
  );
  const message = t(`Odebráno: ${removal.row.name}`, `Видалено: ${removal.row.name}`);
  const undo = t("Vrátit", "Скасувати");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${message}. ${undo}`}
      className={cn(
        "mx-3 min-h-12 flex-row items-center gap-3 rounded-control bg-ink px-4 py-3",
        hasRail(width) ? "mb-2" : "mb-6",
      )}
      onPress={tactile(() => {
        dismiss(removal);
        send(restoreIntent(list)(removal));
      })}
    >
      <Text className="flex-1 text-base text-white" numberOfLines={1}>
        {message}
      </Text>
      <Text className="text-base font-bold text-white underline">{undo}</Text>
    </Pressable>
  );
}

type Update = (old: readonly Removal[]) => readonly Removal[];

function useRemover(setEntries: (update: Update) => void, membership: string, list: List) {
  return useCallback(
    (row: Row) => {
      const entry = { row, membership, purchases: list.purchases };
      const show = () => {
        if (host.snapshot().failed) return;
        setEntries(showRemoval(entry));
      };
      fork(host.send(removeIntent(row)).pipe(Effect.map(show)));
    },
    [membership, list.purchases, setEntries],
  );
}

function useRemovals() {
  const { list, membership } = useHousehold();
  const [entries, setEntries] = useState<readonly Removal[]>([]);
  const dismiss = useCallback((entry: Removal) => {
    setEntries(withoutRemoval(entry));
  }, []);
  const remove = useRemover(setEntries, membership, list);
  const visible = Arr.filter(entries, canRestore({ membership, list }));
  useEffect(() => {
    if (visible.length !== entries.length) {
      setEntries((old) => Arr.filter(old, canRestore({ membership, list })));
    }
  }, [entries.length, visible.length, membership, list]);
  return { remove, visible, dismiss, list };
}

export function ListRemovals({ children }: { readonly children: ReactNode }) {
  const { remove, visible, dismiss, list } = useRemovals();
  return (
    <Remove.Provider value={remove}>
      {children}
      <View accessibilityLiveRegion="polite">
        {Arr.map(visible, (entry) => (
          <Toast key={rowKey(entry.row)} removal={entry} list={list} dismiss={dismiss} />
        ))}
      </View>
    </Remove.Provider>
  );
}
