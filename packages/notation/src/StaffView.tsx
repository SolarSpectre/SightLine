import Svg, { Ellipse, G, Line, Rect, Text } from "react-native-svg";
import type { LayoutOptions, NotationSnippet, StaffLayout } from "./types";
import { layoutStaff, staffStepToY } from "./layout";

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
 * Thin SVG shell over StaffLayout. No domain / engine imports.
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

      {layout.lines.map((line, i) => (
        <Line
          key={`staff-${i}`}
          x1={12}
          x2={layout.width - 12}
          y1={line.y}
          y2={line.y}
          stroke={stroke}
          strokeWidth={1.5}
        />
      ))}

      <Text
        x={layout.clefX}
        y={layout.clefY + 18}
        fill={stroke}
        fontSize={52}
        fontFamily="serif"
      >
        {layout.clef === "treble" ? "𝄞" : "𝄢"}
      </Text>

      {layout.notes.map((note) => (
        <G key={`note-${note.eventIndex}`}>
          {note.ledgerSteps.map((step) => {
            const y = staffStepToY(
              step,
              layout.staffTop,
              layout.lineSpacing,
            );
            return (
              <Line
                key={`ledger-${note.eventIndex}-${step}`}
                x1={note.x - 10}
                x2={note.x + 10}
                y1={y}
                y2={y}
                stroke={stroke}
                strokeWidth={1.5}
              />
            );
          })}
          {note.isRest ? (
            <Rect
              x={note.x - 4}
              y={note.y - 6}
              width={8}
              height={12}
              fill={noteFill}
              opacity={0.7}
            />
          ) : (
            <Ellipse
              cx={note.x}
              cy={note.y}
              rx={7}
              ry={5}
              fill={noteFill}
              rotation={-20}
              origin={`${note.x}, ${note.y}`}
            />
          )}
        </G>
      ))}
    </Svg>
  );
}
