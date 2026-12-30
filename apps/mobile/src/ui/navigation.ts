import * as Arr from "effect/Array";
import { t } from "../locale";

export const hasRail = (width: number) => width >= 700;

export const isDesktop = (width: number) => width >= 1050;

/** Home and Household fill the desktop themselves. Other sections share it with the shopping aside. */
export const showsAside = (input: { readonly width: number; readonly current: string }) =>
  isDesktop(input.width) && input.current !== "/" && input.current !== "/household";

/** The width of a master list beside its detail pane, once the rail has taken its share. */
export const masterWidth = (width: number) =>
  isDesktop(width) ? 312 : Math.round(Math.max(200, Math.min(280, (width - 194) * 0.4)));

export function pageMetrics(width: number) {
  if (isDesktop(width)) return { padding: 34, gap: 22, footer: "px-8.5 py-3" };
  if (hasRail(width)) return { padding: 28, gap: 22, footer: "px-7 py-3" };
  if (width <= 365) return { padding: 14, gap: 13, footer: "px-3.5 pt-2 pb-6" };
  return { padding: 20, gap: 17, footer: "px-5 pt-3 pb-7" };
}

/** Pulls the outer phone tabs slightly inward from the screen edges. */
export function phoneNavLayout(width: number) {
  const compact = width <= 365;
  return {
    compact,
    row: compact
      ? "flex-row items-end overflow-visible border-t border-line bg-white px-2 pb-1.5 pt-1"
      : "flex-row items-end overflow-visible border-t border-line bg-white px-4 pb-1.5 pt-1",
    homeSlot: compact
      ? "-mt-4 w-16.5 self-start items-center justify-center overflow-visible"
      : "-mt-4.5 w-17.5 self-start items-center justify-center overflow-visible",
  };
}

export const tabs = [
  { key: "/", label: () => t("Domů", "Головна"), symbol: "home" },
  { key: "/plan", label: () => t("Kuchařka", "Рецепти"), symbol: "book" },
  { key: "/list", label: () => t("Nákup", "Покупки"), symbol: "cart" },
  { key: "/restock", label: () => t("Spíž", "Комора"), symbol: "shelves" },
  { key: "/household", label: () => t("Domácnost", "Домівка"), symbol: "people" },
] as const;

/** Phone bottom bar: Household and Cookbook, floating center Home button, two shopping tabs. */
export const phoneTabs = [tabs[4], tabs[1], tabs[0], tabs[2], tabs[3]] as const;

const sections = new Map([
  ...Arr.map(["/recipe", "/recipe-edit", "/kitchen"], (path) => [path, "/plan"] as const),
  ["/merge", "/restock"] as const,
  ...Arr.map(
    [
      "/members",
      "/shopping-settings",
      "/ai-settings",
      "/request",
      "/invite",
      "/remove",
      "/units",
      "/unit-add",
      "/unit-link",
    ],
    (path) => [path, "/household"] as const,
  ),
  ...Arr.map(
    ["/add", "/item", "/buy", "/custom", "/sync", "/conflict"],
    (path) => [path, "/list"] as const,
  ),
]);

export const sectionFor = (path: string) => sections.get(path) ?? path;

const railPositions = new Map<string, number>(
  Arr.map(tabs, (tab, index) => [tab.key, index] as const),
);
const phonePositions = new Map<string, number>(
  Arr.map(phoneTabs, (tab, index) => [tab.key, index] as const),
);

export const entryDirection = ({
  from,
  to,
  rail = true,
}: {
  readonly from: string;
  readonly to: string;
  readonly rail?: boolean;
}) => {
  const positions = rail ? railPositions : phonePositions;
  const start = positions.get(sectionFor(from));
  const end = positions.get(sectionFor(to));
  return start === undefined || end === undefined ? 0 : Math.sign(end - start);
};

export const sectionDistance = 28;
export const phoneDistance = 16;

// A new Android fragment can spend the entire animation mounting. Hold its
// starting position until appearance, without consuming the section change.
export function sectionEntry(input: {
  readonly from: string;
  readonly to: string;
  readonly focused: boolean;
  readonly enabled: boolean;
  readonly appeared: boolean;
  readonly rail?: boolean;
}) {
  const offset = input.focused && input.enabled ? entryDirection(input) * sectionDistance : 0;
  return { offset, ready: input.focused && input.appeared };
}

export const isSectionRoot = (name: string) => name === "(main)";
