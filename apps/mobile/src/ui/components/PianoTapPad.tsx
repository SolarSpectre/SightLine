import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { midiToPitchName } from "@sightline/notation";
import { colors, space } from "../theme";

type Props = {
  /** MIDI pitches to offer (usually around the drill). */
  palette: number[];
  disabled?: boolean;
  onSubmit: (pitchesMidi: number[]) => void;
};

export function PianoTapPad({ palette, disabled, onSubmit }: Props) {
  const [taps, setTaps] = useState<number[]>([]);
  const uniquePalette = useMemo(
    () => [...new Set(palette)].sort((a, b) => a - b),
    [palette],
  );

  return (
    <View style={styles.wrap}>
      <Text style={styles.caption}>Tap the pitches in order</Text>
      <View style={styles.keys}>
        {uniquePalette.map((midi) => (
          <Pressable
            key={midi}
            accessibilityRole="button"
            accessibilityLabel={`Play ${midiToPitchName(midi)}`}
            disabled={disabled}
            onPress={() => setTaps((prev) => [...prev, midi])}
            style={({ pressed }) => [
              styles.key,
              pressed && styles.keyPressed,
              disabled && styles.dim,
            ]}
          >
            <Text style={styles.keyText}>{midiToPitchName(midi)}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.sequence} accessibilityLiveRegion="polite">
        {taps.length === 0
          ? "No notes yet"
          : taps.map(midiToPitchName).join(" · ")}
      </Text>

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear taps"
          disabled={disabled || taps.length === 0}
          onPress={() => setTaps([])}
          style={({ pressed }) => [
            styles.secondary,
            (pressed || taps.length === 0) && styles.dim,
          ]}
        >
          <Text style={styles.secondaryText}>Clear</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Submit answer"
          disabled={disabled || taps.length === 0}
          onPress={() => {
            onSubmit(taps);
            setTaps([]);
          }}
          style={({ pressed }) => [
            styles.primary,
            (pressed || taps.length === 0) && styles.dim,
          ]}
        >
          <Text style={styles.primaryText}>Check</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.sm,
  },
  caption: {
    color: colors.textMuted,
    fontSize: 14,
  },
  keys: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  key: {
    backgroundColor: colors.bgElevated,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    minWidth: 52,
    alignItems: "center",
  },
  keyPressed: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  keyText: {
    color: colors.text,
    fontWeight: "600",
    fontSize: 13,
  },
  sequence: {
    color: colors.text,
    fontSize: 15,
    minHeight: 22,
  },
  row: {
    flexDirection: "row",
    gap: space.sm,
    marginTop: space.xs,
  },
  primary: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: space.md,
    alignItems: "center",
  },
  primaryText: {
    color: "#06221f",
    fontWeight: "700",
    fontSize: 16,
  },
  secondary: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  secondaryText: {
    color: colors.textMuted,
    fontWeight: "600",
  },
  dim: {
    opacity: 0.5,
  },
});
