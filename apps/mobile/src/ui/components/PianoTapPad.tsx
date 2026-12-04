import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, space } from "../theme";

type Props = {
  /** Chromatic MIDI pitches to offer (full octave+, never answer-only). */
  palette: number[];
  disabled?: boolean;
  onSubmit: (pitchesMidi: number[]) => void;
};

const BLACK_OFFSETS = new Set([1, 3, 6, 8, 10]);

/**
 * Piano-like pad without pitch-name labels so learners must read the staff.
 * Screen-reader labels stay generic ("piano key") to avoid giving the answer.
 */
export function PianoTapPad({ palette, disabled, onSubmit }: Props) {
  const [taps, setTaps] = useState<number[]>([]);
  const keys = useMemo(
    () => [...new Set(palette)].sort((a, b) => a - b),
    [palette],
  );

  return (
    <View style={styles.wrap}>
      <Text style={styles.caption}>Play the notes you see, in order</Text>
      <View style={styles.keys}>
        {keys.map((midi, i) => {
          const isBlack = BLACK_OFFSETS.has(((midi % 12) + 12) % 12);
          return (
            <Pressable
              key={midi}
              accessibilityRole="button"
              accessibilityLabel={`Piano key ${i + 1}`}
              disabled={disabled}
              onPress={() => setTaps((prev) => [...prev, midi])}
              style={({ pressed }) => [
                styles.key,
                isBlack ? styles.blackKey : styles.whiteKey,
                pressed && styles.keyPressed,
                disabled && styles.dim,
              ]}
            />
          );
        })}
      </View>

      <Text style={styles.sequence} accessibilityLiveRegion="polite">
        {taps.length === 0
          ? "No notes yet"
          : `${taps.length} note${taps.length === 1 ? "" : "s"} tapped`}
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
    gap: 4,
    alignItems: "flex-end",
  },
  key: {
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  whiteKey: {
    width: 28,
    height: 72,
    backgroundColor: colors.pianoWhite,
  },
  blackKey: {
    width: 22,
    height: 48,
    backgroundColor: colors.pianoBlack,
    marginHorizontal: -2,
  },
  keyPressed: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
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
