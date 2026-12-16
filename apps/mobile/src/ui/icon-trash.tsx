import Svg, { Path } from "react-native-svg";

/** A waste bin outline in the stroke style of `Icon`, drawn in white for delete actions. */
export function TrashIcon({ size = 22 }: { readonly size?: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="white"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
    >
      <Path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6" />
    </Svg>
  );
}
