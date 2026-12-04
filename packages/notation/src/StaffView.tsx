import Svg, { Ellipse, G, Line, Path, Rect, Text } from "react-native-svg";
import { buildStaffDrawables } from "./drawables";
import { layoutStaff } from "./layout";
import type { LayoutOptions, NotationSnippet, StaffLayout } from "./types";

export type StaffViewProps = {
  snippet: NotationSnippet;
  layoutOptions?: LayoutOptions;
  /** Precomputed layout; when omitted, layoutStaff runs. */
  layout?: StaffLayout;
  stroke?: string;
  noteFill?: string;
  background?: string;
};

/**
 * Thin SVG shell over StaffLayout via buildStaffDrawables.
 */
export function StaffView({
  snippet,
  layoutOptions,
  layout: layoutProp,
  stroke = "#e8eef5",
  noteFill = "#e8eef5",
  background = "transparent",
}: StaffViewProps) {
  const layout = layoutProp ?? layoutStaff(snippet, layoutOptions);
  const drawables = buildStaffDrawables(layout);

  return (
    <Svg
      width="100%"
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      accessibilityLabel={`${layout.clef} clef staff with ${layout.notes.filter((n) => !n.isRest).length} notes`}
    >
      {background !== "transparent" ? (
        <Rect
          x={0}
          y={0}
          width={layout.width}
          height={layout.height}
          fill={background}
        />
      ) : null}

      {drawables.map((d, i) => {
        const key = `${d.kind}-${i}`;
        switch (d.kind) {
          case "staffLine":
            return (
              <Line
                key={key}
                x1={d.x1}
                x2={d.x2}
                y1={d.y}
                y2={d.y}
                stroke={stroke}
                strokeWidth={1.5}
              />
            );
          case "clef":
            return (
              <Text
                key={key}
                x={d.x}
                y={d.y + 18}
                fill={stroke}
                fontSize={52}
                fontFamily="serif"
              >
                {d.clef === "treble" ? "𝄞" : "𝄢"}
              </Text>
            );
          case "keyAccidental":
          case "accidental":
            return (
              <Text
                key={key}
                x={d.x}
                y={d.y + 5}
                fill={stroke}
                fontSize={18}
                fontFamily="serif"
                textAnchor="middle"
              >
                {d.accidental === "sharp"
                  ? "♯"
                  : d.accidental === "flat"
                    ? "♭"
                    : "♮"}
              </Text>
            );
          case "timeSignature":
            return (
              <G key={key}>
                <Text
                  x={d.x}
                  y={d.y - 4}
                  fill={stroke}
                  fontSize={18}
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {d.numerator}
                </Text>
                <Text
                  x={d.x}
                  y={d.y + 16}
                  fill={stroke}
                  fontSize={18}
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {d.denominator}
                </Text>
              </G>
            );
          case "ledger":
            return (
              <Line
                key={key}
                x1={d.x1}
                x2={d.x2}
                y1={d.y}
                y2={d.y}
                stroke={stroke}
                strokeWidth={1.5}
              />
            );
          case "notehead":
            return (
              <Ellipse
                key={key}
                cx={d.x}
                cy={d.y}
                rx={7}
                ry={5}
                fill={d.filled ? noteFill : "transparent"}
                stroke={noteFill}
                strokeWidth={1.5}
                transform={`rotate(-20 ${d.x} ${d.y})`}
              />
            );
          case "stem":
            return (
              <Line
                key={key}
                x1={d.x}
                x2={d.x}
                y1={d.y1}
                y2={d.y2}
                stroke={stroke}
                strokeWidth={1.5}
              />
            );
          case "flag": {
            const dir = d.direction === "up" ? 1 : -1;
            const paths = [];
            for (let f = 0; f < d.count; f += 1) {
              const y = d.y + dir * f * 8;
              paths.push(
                <Path
                  key={`${key}-f${f}`}
                  d={`M ${d.x} ${y} C ${d.x + 10} ${y + dir * 4}, ${d.x + 12} ${y + dir * 12}, ${d.x + 4} ${y + dir * 14}`}
                  stroke={stroke}
                  strokeWidth={1.5}
                  fill="none"
                />,
              );
            }
            return <G key={key}>{paths}</G>;
          }
          case "beam":
            return (
              <Line
                key={key}
                x1={d.x1}
                x2={d.x2}
                y1={d.y1}
                y2={d.y2}
                stroke={stroke}
                strokeWidth={4}
                strokeLinecap="butt"
              />
            );
          case "rest":
            return (
              <Rect
                key={key}
                x={d.x - 4}
                y={d.y - 6}
                width={8}
                height={12}
                fill={noteFill}
                opacity={0.7}
              />
            );
          default:
            return null;
        }
      })}
    </Svg>
  );
}
