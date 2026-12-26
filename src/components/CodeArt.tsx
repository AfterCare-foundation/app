// A simple QR symbol for the scan area. Decoration: the text on the screen says what to do.

import Svg, { Rect } from "react-native-svg";

const DOTS = [
  [11, 1], [11, 5], [9, 9], [13, 9], [17, 11], [21, 9], [1, 11], [5, 11],
  [11, 13], [15, 15], [19, 15], [11, 19], [15, 19], [21, 19], [13, 22], [18, 22],
] as const;

export function CodeArt({ size = 132, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {([[0, 0], [16, 0], [0, 16]] as const).map(([x, y]) => [
        <Rect key={`o${x}${y}`} x={x + 0.75} y={y + 0.75} width={6.5} height={6.5} rx={1.9} fill="none" stroke={color} strokeWidth={1.5} />,
        <Rect key={`i${x}${y}`} x={x + 2.75} y={y + 2.75} width={2.5} height={2.5} rx={0.8} fill={color} />,
      ])}
      {DOTS.map(([x, y]) => (
        <Rect key={`${x}-${y}`} x={x} y={y} width={2} height={2} rx={0.7} fill={color} />
      ))}
    </Svg>
  );
}
