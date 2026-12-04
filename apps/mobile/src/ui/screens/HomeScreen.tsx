import { Pressable, StyleSheet, Text, View } from "react-native";
import type { DailyGoalState, Instrument, StreakState } from "../../domain";
import { formatMinutesLeft } from "../session-minutes";
import { colors, space } from "../theme";

type Props = {
  instrument: Instrument;
  daily: DailyGoalState;
  streak: StreakState;
  busy?: boolean;
  onStartSightReading: () => void;
  onStartTheory: () => void;
  onOpenSongs: () => void;
  onSwitchInstrument: () => void;
};

export function HomeScreen({
  instrument,
  daily,
  streak,
  busy,
  onStartSightReading,
  onStartTheory,
  onOpenSongs,
  onSwitchInstrument,
}: Props) {
  const remaining = Math.max(0, daily.goalMinutes - daily.completedMinutes);

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Sightline</Text>
      <Text style={styles.headline}>Today</Text>

      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{formatMinutesLeft(remaining)}</Text>
          <Text style={styles.statLabel}>min left of {daily.goalMinutes}</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{streak.current}</Text>
          <Text style={styles.statLabel}>
            day streak{streak.best > 0 ? ` · best ${streak.best}` : ""}
          </Text>
        </View>
      </View>

      <Text style={styles.meta}>
        Instrument: {instrument === "piano" ? "Piano" : "Voice"}
      </Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Start sight reading"
        disabled={busy}
        onPress={onStartSightReading}
        style={({ pressed }) => [
          styles.cta,
          (pressed || busy) && styles.ctaPressed,
        ]}
      >
        <Text style={styles.ctaText}>Start sight reading</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Start theory"
        disabled={busy}
        onPress={onStartTheory}
        style={({ pressed }) => [
          styles.secondaryCta,
          (pressed || busy) && styles.ctaPressed,
        ]}
      >
        <Text style={styles.secondaryCtaText}>Practice theory</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Songs"
        disabled={busy}
        onPress={onOpenSongs}
        style={({ pressed }) => [
          styles.secondaryCta,
          (pressed || busy) && styles.ctaPressed,
        ]}
      >
        <Text style={styles.secondaryCtaText}>Songs</Text>
        <Text style={styles.ctaHint}>Finish songs from Spotify</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Switch instrument"
        disabled={busy}
        onPress={onSwitchInstrument}
        style={styles.link}
      >
        <Text style={styles.linkText}>Switch instrument</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: space.lg,
    paddingTop: 72,
    gap: space.md,
  },
  brand: {
    color: colors.accent,
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  headline: {
    color: colors.text,
    fontSize: 34,
    fontWeight: "700",
  },
  stats: {
    flexDirection: "row",
    gap: space.md,
    marginTop: space.sm,
  },
  stat: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
  },
  statValue: {
    color: colors.text,
    fontSize: 36,
    fontWeight: "700",
  },
  statLabel: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 4,
  },
  meta: {
    color: colors.textMuted,
    fontSize: 15,
    marginTop: space.sm,
  },
  cta: {
    marginTop: space.lg,
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: space.md + 2,
    alignItems: "center",
  },
  secondaryCta: {
    backgroundColor: colors.bgElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.md + 2,
    alignItems: "center",
  },
  ctaPressed: {
    opacity: 0.85,
  },
  ctaText: {
    color: "#06221f",
    fontSize: 17,
    fontWeight: "700",
  },
  secondaryCtaText: {
    color: colors.text,
    fontSize: 17,
    fontWeight: "600",
  },
  ctaHint: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 2,
  },
  link: {
    alignItems: "center",
    paddingVertical: space.sm,
  },
  linkText: {
    color: colors.textMuted,
    fontSize: 15,
  },
});
