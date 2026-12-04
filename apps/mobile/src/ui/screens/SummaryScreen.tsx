import { Pressable, StyleSheet, Text, View } from "react-native";
import type { PracticeSession, SongTarget } from "../../domain";
import { ProgressBar } from "../components/ProgressBar";
import { formatPracticeMinutes } from "../session-minutes";
import { songProgressLabel } from "../songs-display";
import { colors, space } from "../theme";

type Props = {
  session: PracticeSession;
  minutes: number;
  /** The linked song as it stands after this session. */
  song?: SongTarget;
  onDone: () => void;
};

export function SummaryScreen({ session, minutes, song, onDone }: Props) {
  const doneLabel = song ? "Back to songs" : "Back to home";
  const hits = session.attempts.filter((a) => a.result === "hit").length;
  const misses = session.attempts.filter((a) => a.result === "miss").length;
  const partials = session.attempts.filter((a) => a.result === "partial").length;

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Sightline</Text>
      <Text style={styles.headline}>Session complete</Text>
      <Text style={styles.sub}>
        {session.instrument === "piano" ? "Piano" : "Voice"} ·{" "}
        {session.attempts.length} attempts ·{" "}
        {formatPracticeMinutes(minutes)} credited
      </Text>

      <View style={styles.row}>
        <Stat label="Hits" value={hits} tone={colors.hit} />
        <Stat label="Misses" value={misses} tone={colors.miss} />
        <Stat label="Partial" value={partials} tone={colors.partial} />
      </View>

      {song ? (
        <View style={styles.song}>
          <Text style={styles.songTitle} numberOfLines={1}>
            {song.title}
          </Text>
          <ProgressBar ratio={song.completionRatio} />
          <Text
            style={[
              styles.songLabel,
              song.practiceStatus === "finished" && { color: colors.hit },
            ]}
          >
            {song.practiceStatus === "finished"
              ? "Song finished!"
              : songProgressLabel(song)}
          </Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={doneLabel}
        onPress={onDone}
        style={({ pressed }) => [styles.cta, pressed && { opacity: 0.85 }]}
      >
        <Text style={styles.ctaText}>{doneLabel}</Text>
      </Pressable>
    </View>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: string;
}) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color: tone }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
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
    fontSize: 32,
    fontWeight: "700",
  },
  sub: {
    color: colors.textMuted,
    fontSize: 15,
  },
  row: {
    flexDirection: "row",
    gap: space.sm,
    marginTop: space.md,
  },
  stat: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    alignItems: "center",
  },
  statValue: {
    fontSize: 28,
    fontWeight: "700",
  },
  statLabel: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 4,
  },
  song: {
    backgroundColor: colors.bgElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.sm,
  },
  songTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: "600",
  },
  songLabel: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: "600",
  },
  cta: {
    marginTop: space.xl,
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: space.md + 2,
    alignItems: "center",
  },
  ctaText: {
    color: "#06221f",
    fontSize: 17,
    fontWeight: "700",
  },
});
