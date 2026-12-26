// How to scan: this phone held flat above a card or another phone that lies flat. A drawing, so
// nobody has to switch the camera on to find out. Decoration: the text beside it says the same.

import Svg, { G, Line, Rect } from "react-native-svg";

import { colors } from "../theme";

/** Lays a flat rectangle down in the drawing. */
const flat = (x: number, y: number) => `matrix(0.86 0.2 -0.62 0.42 ${x} ${y})`;

const QR = [
  [0, 0, 9, 9], [19, 0, 9, 9], [0, 19, 9, 9],
  [12, 2, 4, 4], [12, 10, 5, 4], [2, 12, 5, 4], [20, 12, 4, 5], [12, 18, 4, 5], [18, 20, 5, 4], [24, 24, 4, 4],
] as const;

export function PlacementArt({ size = 210 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 200 200" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {/* the card or the other phone */}
      <G transform={flat(80, 122)}>
        <Rect x={0} y={0} width={84} height={76} rx={7} fill="#ffffff" />
        <G transform="translate(18 14) scale(1.7)">
          {QR.map(([x, y, w, h], i) => (
            <Rect key={i} x={x} y={y} width={w} height={h} fill="#17102b" />
          ))}
        </G>
      </G>
      {/* what the camera sees */}
      {([[87, 132], [128, 141], [57, 152], [98, 161]] as const).map(([x, y], i) => (
        <Line key={i} x1={92} y1={51} x2={x} y2={y} stroke={colors.teal} strokeWidth={1.75} strokeDasharray="4 5" opacity={0.75} />
      ))}
      {/* this phone */}
      <G transform={flat(66, 27)}>
        <Rect x={0} y={0} width={106} height={62} rx={10} fill="#1c1934" stroke={colors.violetLight} strokeWidth={2.5} />
      </G>
    </Svg>
  );
}
