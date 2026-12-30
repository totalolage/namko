import Svg, { Path } from "react-native-svg";
import { wordmark } from "../../../../packages/core/src/wordmark";
import { locale, t } from "../locale";
import { placeholderColor } from "./placeholder";

const brandOrange = "#f47a0b";
const leafGreen = "#14573b";
const danger = "#b42318";
const muted = "#596358";

// Navigation icons follow the line art in docs/design/screens.html.
const paths = {
  home: "M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5H15V15h-6v6.5H4.5A1.5 1.5 0 0 1 3 20z",
  book: "M4 18V6a3 3 0 0 1 3-3h13v13H7a2.5 2.5 0 0 0 0 5h13v-5M9 3v8l2.5-2 2.5 2V3",
  calendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18M9 15l2 2 4-4",
  cart: "M2 3h3l3 13h11M6 7h16l-2.5 6H7.5M10 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0M19 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  shelves: "M2 10h20M2 21h20M5 10V3h5v7m4 0V5h5v5M5 21v-5h6v5m4 0v-7h4v7",
  stock: "M3 8h13l-3-3m3 3-3 3M21 16H8l3 3m-3-3 3-3M4 12v4M20 8v4",
  pot: "M4 10h16v6q0 4-4 4H8q-4 0-4-4zM2 12h2m16 0h2M3 7l17-2M9 4l4-.5M8 1v1",
  people:
    "M15 21v-2a6 6 0 0 0-12 0v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8m7-7a4 4 0 0 1 0 7m2 4q4 1 4 7",
  check: "M4 12l5 5L20 6",
  trash:
    "M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5.5 6l.9 13a2 2 0 0 0 2 2h7.2a2 2 0 0 0 2-2l.9-13M10 10v7m4-7v7",
  plus: "M12 4v16M4 12h16",
  pencil: "M3 21l1-5L16.5 3.5a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20zM14 6l4 4",
  back: "M14 5l-7 7 7 7",
  go: "M9 5l7 7-7 7",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2",
  cloud: "M6 18a5 5 0 0 1 0-10 7 7 0 0 1 13 2q6 6 0 8H6M4 3l16 18",
  down: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  emptyCalendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18",
  emptyPantry: "M6 4h12v16H6zM6 12h12M6 4 1 2v20l5-2M18 4l5-2v20l-5-2M3.5 11v2M20.5 11v2",
  bag: "M4 8h16l1 13H3zM8 9V7a4 4 0 0 1 8 0v2",
  close: "M6 6l12 12M6 18 18 6",
  up: "M6 14l6-6 6 6",
  open: "M6 9l6 6 6-6",
  more: "M5 10v3m7-3v3m7-3v3",
  dotsVertical:
    "M12.8 5a.8.8 0 1 1-1.6 0 .8.8 0 0 1 1.6 0M12.8 12a.8.8 0 1 1-1.6 0 .8.8 0 0 1 1.6 0M12.8 19a.8.8 0 1 1-1.6 0 .8.8 0 0 1 1.6 0",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm5 16h.01",
  user: "M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  ruler:
    "M21.3 8.7l-6-6a1 1 0 0 0-1.4 0L2.7 13.9a1 1 0 0 0 0 1.4l6 6a1 1 0 0 0 1.4 0l11.2-11.2a1 1 0 0 0 0-1.4zM7.5 10.5l2 2M10.5 7.5l2 2M13.5 4.5l2 2",
  gallery:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M21 16l-5-5-9 9",
  sparkles:
    "M10 6Q10 13 17 13Q10 13 10 20Q10 13 3 13Q10 13 10 6zM18 4v4M16 6h4M18.5 17v3M17 18.5h3",
};
export type SymbolName = keyof typeof paths;
export function Icon({
  name,
  size = 22,
  color = "#222820",
  active = false,
}: {
  readonly name: SymbolName;
  readonly size?: number;
  readonly color?: string;
  readonly active?: boolean;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={active ? 2.5 : 1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
    >
      <Path d={paths[name]} />
    </Svg>
  );
}
export const PlaceholderIcon = ({
  name,
  size,
}: {
  readonly name: SymbolName;
  readonly size: number;
}) => <Icon name={name} size={size} color={placeholderColor} />;

export const TrashMark = () => <Icon name="trash" size={24} color={danger} />;

/** The recipe editor row's remove mark: a muted cross. */
export const RemoveMark = () => <Icon name="close" size={20} color={muted} />;

export function Wordmark({ large = false }: { readonly large?: boolean }) {
  const { orange, leaf } = wordmark[locale()];
  return (
    <Svg
      accessibilityLabel={t("Ňamko", "Нямко")}
      accessibilityRole="image"
      width={large ? 185 : 115}
      height={large ? 61 : 38}
      viewBox={wordmark.viewBox}
    >
      <Path fill={brandOrange} fillRule="evenodd" d={orange} />
      <Path fill={leafGreen} d={leaf} />
    </Svg>
  );
}
