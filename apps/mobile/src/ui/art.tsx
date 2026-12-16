import Svg, { Ellipse, Path } from "react-native-svg";
import { locale, t } from "../locale";

const tomato = "#d81308";
const sprout = "#105529";
const stone = "#596358";

// Approved line art and Czech wordmark from docs/design/screens.html.
const paths = {
  list: "M4 5h16v16H4z M9 3v4m6-4v4M8 11l1 1 2-2m2 1h3m-8 5 1 1 2-2m2 1h3",
  plan: "M5 5h13a2 2 0 0 1 2 2v14H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h12M3 18q0-2 3-2h14M8 6v5l2-1 2 1V6",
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
  cartOff:
    "M2 4h3l2.5 11h2M6 7h8m5 0h3l-2 8h-5M4 21 21 2M10 19a1 1 0 1 0 0 2 1 1 0 1 0 0-2M19 19a1 1 0 1 0 0 2 1 1 0 1 0 0-2",
  bag: "M4 8h16l1 13H3zM8 9V7a4 4 0 0 1 8 0v2",
  close: "M6 6l12 12M6 18 18 6",
  up: "M6 14l6-6 6 6",
  open: "M6 9l6 6 6-6",
  more: "M5 10v3m7-3v3m7-3v3",
  camera: "M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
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
export const TrashMark = () => <Icon name="trash" size={24} color={tomato} />;

/** The empty photo tile's mark: a gray camera outline. */
export const CameraMark = ({ size }: { readonly size: number }) => (
  <Icon name="camera" size={size} color={stone} />
);
// The Czech "ňam" and the Ukrainian "Ням" share the closing "ko" and its sprout.
function WordmarkStart() {
  if (locale() === "uk")
    return (
      <>
        <Path
          fillRule="evenodd"
          d="M5 9h15l-4 14h12l4-14h14l-9 35H23l4-14H14l-3 14H-2zm62 35H55l2-10-9 10H36l12-12c-12-9 4-18 13-16h13zm-6-21q-12 0-7 6h6z"
        />
        <Path d="M68 44l9-28h11l3 13 10-13h12l-5 28H97l3-14-10 12h-5l-2-12-4 14z" />
      </>
    );
  return (
    <>
      <Path d="M5 44Q0 45 4 38L11 14Q7 6 18 8Q22 8 24 13L31 28L35 13Q32 6 43 8Q47 8 44 14L36 42Q28 48 24 39L17 23L13 40Q12 45 5 44M15 2l4-2 5 4 6-4 4 2-10 7Z" />
      <Path
        fillRule="evenodd"
        d="M44 21Q55 11 67 18C74 23 62 35 68 39Q68 46 56 44L54 41Q38 50 38 38C38 28 54 28 57 23Q56 19 51 24Q42 29 44 21M54 31C47 33 47 42 53 36Z"
      />
      <Path d="M66 44L73 19Q76 14 84 17L84 21Q94 11 99 20Q116 9 112 27L108 38Q110 47 96 44L100 26Q97 22 94 32L90 44H79L84 26Q81 22 78 32L75 44Z" />
    </>
  );
}

export function Wordmark({ large = false }: { readonly large?: boolean }) {
  return (
    <Svg
      accessibilityLabel={t("Ňamko", "Нямко")}
      accessibilityRole="image"
      width={large ? 185 : 109}
      height={large ? 55 : 38}
      viewBox="-3 -2 174 51"
      fill={tomato}
    >
      <WordmarkStart />
      <Path d="M108 44L117 10Q130 3 128 12L123 28L136 16Q149 15 140 23L131 29L137 38Q144 44 129 44L121 34L118 44Z" />
      <Path
        fillRule="evenodd"
        d="M154 16C135 14 127 45 148 45C167 46 175 15 154 16M153 23C148 23 144 36 149 36C154 36 158 23 153 23"
      />
      <Path fill={sprout} d="M153 18C152 1 161 7 168 1C168 14 157 12 153 18" />
    </Svg>
  );
}

export function CookbookCover() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 160 100">
      <Ellipse cx="80" cy="82" rx="43" ry="5" fill={stone} opacity={0.18} />
      <Path d="M47 48h66v15q0 18-17 18H64Q47 81 47 63Z" fill={tomato} />
      <Path d="M49 55H36v6h13m62-6h13v6h-13" fill={stone} />
      <Path
        d="M55 56v9q0 8 8 8"
        stroke="white"
        opacity={0.6}
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      <Path
        d="M42 43Q48 32 75 29v-7h14v7q20 2 28 14Z"
        fill={tomato}
        opacity={0.85}
        transform="rotate(-9 80 38)"
      />
      <Path
        d="M40 43h79"
        stroke={stone}
        strokeWidth="4"
        strokeLinecap="round"
        transform="rotate(-9 80 38)"
      />
      <Path d="M101 26Q91 13 109 11q0 12-8 15m3 1q8-11 19-6-6 10-19 6" fill={sprout} />
    </Svg>
  );
}
