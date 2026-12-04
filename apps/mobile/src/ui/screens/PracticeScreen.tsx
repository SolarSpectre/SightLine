import { Pressable, StyleSheet, Text, View } from "react-native";
import { StaffView } from "@sightline/notation";
import type { Attempt, Instrument, PracticeSession } from "../../domain";
import { FeedbackBanner } from "../components/FeedbackBanner";
import { PianoTapPad } from "../components/PianoTapPad";
import { VoiceSelfGrade } from "../components/VoiceSelfGrade";
import { pianoKeyRangeForDrill } from "../piano-range";
import { practiceDisplayIndex } from "../practice-display";
import { colors, space } from "../theme";

type Props = {
  instrument: Instrument;
  session: PracticeSession;
  feedback?: { result: Attempt["result"]; drillIndex: number };
  busy?: boolean;
  onPianoSubmit: (pitchesMidi: number[]) => void;
  onVoiceGrade: (choice: "hit" | "miss") => void;
  onExit: () => void;
};

export function PracticeScreen({
  instrument,
  session,
  feedback,
  busy,
  onPianoSubmit,
  onVoiceGrade,
  onExit,
}: Props) {
  const displayIndex = practiceDisplayIndex(session, feedback);
  const drill = session.planned[displayIndex];
  const progress = `${Math.min(displayIndex + 1, session.planned.length)} / ${session.planned.length}`;
  const showingFeedback = Boolean(feedback);

  return (
    <View style={styles.screen}>
      <View style={styles.topRow}>
        <Text style={styles.brand}>Sightline</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to home"
          disabled={busy}
          onPress={onExit}
          style={({ pressed }) => [styles.back, pressed && styles.dim]}
        >
          <Text style={styles.backText}>Home</Text>
        </Pressable>
      </View>
      <Text style={styles.progress}>Drill {progress}</Text>

      {drill ? (
        <>
          <Text style={styles.prompt}>{drill.prompt}</Text>
          <View style={styles.staff}>
            <StaffView
              snippet={drill.notation}
              stroke={colors.text}
              noteFill={colors.accent}
              background={colors.bgElevated}
            />
          </View>

          {feedback ? <FeedbackBanner result={feedback.result} /> : null}

          {instrument === "piano" ? (
            <PianoTapPad
              palette={pianoKeyRangeForDrill(drill)}
              disabled={busy || showingFeedback}
              onSubmit={onPianoSubmit}
            />
          ) : (
            <VoiceSelfGrade
              disabled={busy || showingFeedback}
              onGrade={onVoiceGrade}
            />
          )}
        </>
      ) : (
        <Text style={styles.prompt}>Wrapping up…</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: space.lg,
    paddingTop: 56,
    gap: space.md,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brand: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  back: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backText: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: "600",
  },
  progress: {
    color: colors.textMuted,
    fontSize: 14,
  },
  prompt: {
    color: colors.text,
    fontSize: 20,
    fontWeight: "600",
    lineHeight: 26,
  },
  staff: {
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 160,
  },
  dim: {
    opacity: 0.6,
  },
});
