import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  type EntityKind,
  itemTranslationAliases,
  localizedEntityName,
} from "../../../../../packages/core/src/enrichment";
import { useLocale } from "../../locale";
import { fork } from "../../runtime/request-intent";
import type { StoredPhoto } from "../plan/stored-photo";
import { getEnrichmentSnapshot, loadEnrichmentBlob, subscribeEnrichment } from "./store";

export function useEnrichment() {
  return useSyncExternalStore(subscribeEnrichment, getEnrichmentSnapshot, getEnrichmentSnapshot);
}

export function useLocalizedName(input: {
  readonly kind: EntityKind;
  readonly id: string;
  readonly fallbackName: string;
}): string {
  const { manifest } = useEnrichment();
  const locale = useLocale();
  return localizedEntityName(manifest, input.kind, input.id, input.fallbackName, locale);
}

export function useItemAliases(
  catalog?: ReadonlyMap<string, string>,
): ReadonlyMap<string, readonly string[]> {
  const { manifest } = useEnrichment();
  return useMemo(() => itemTranslationAliases({ manifest, catalog }), [manifest, catalog]);
}

function blobKey(membership: string, sha256: string | undefined): string {
  if (membership === "" || sha256 === undefined || sha256 === "") return "";
  return `${membership}:${sha256}`;
}

function toStoredPhoto(uri: Option.Option<string>): StoredPhoto {
  return Option.match(uri, {
    onNone: (): StoredPhoto => ({ kind: "unavailable" }),
    onSome: (value): StoredPhoto => ({ kind: "ready", uri: value }),
  });
}

function subscribeBlob(membership: string, sha256: string, onResult: (photo: StoredPhoto) => void) {
  let active = true;
  const cancel = fork(
    loadEnrichmentBlob(membership, sha256).pipe(
      Effect.tap((uri) => Effect.sync(() => active && onResult(toStoredPhoto(uri)))),
      Effect.asVoid,
    ),
  );
  return () => {
    active = false;
    cancel();
  };
}

export function useEnrichmentBlob(sha256: string | undefined): StoredPhoto {
  const { membership } = useEnrichment();
  const [resolved, setResolved] = useState<{ readonly key: string; readonly photo: StoredPhoto }>({
    key: "",
    photo: { kind: "empty" },
  });
  const key = blobKey(membership, sha256);

  useEffect(() => {
    if (key === "" || sha256 === undefined) return;
    return subscribeBlob(membership, sha256, (photo) => setResolved({ key, photo }));
  }, [key, membership, sha256]);

  if (key === "") return { kind: "empty" };
  return resolved.key === key ? resolved.photo : { kind: "loading" };
}
