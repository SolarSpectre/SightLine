import { StyleSheet, Text, View } from "react-native";
import { StaffView } from "@sightline/notation";
import type { Attempt, Instrument, PracticeSession } from "../../domain";
import { FeedbackBanner } from "../components/FeedbackBanner";
import { PianoTapPad } from "../components/PianoTapPad";
import { VoiceSelfGrade } from "../components/VoiceSelfGrade";
import { colors, space } from "../theme";

type Props = {
  instrument: Instrument;
  session: PracticeSession;
  feedback?: { result: Attempt["result"]; drillIndex: number };
  busy?: boolean;
  onPianoSubmit: (pitchesMidi: number[]) => void;
  onVoiceGrade: (choice: "hit" | "miss") => void;
};

function paletteForDrill(session: PracticeSession, drillIndex: number): number[] {
  const drill = session.planned[drillIndex];
  if (!drill) {
    return [60, 62, 64, 65, 67];
  }
  const fromStaff = drill.notation.events
    .map((e) => e.pitchMidi)
    .filter((p): p is number => p != null);
  if (drill.expected.kind === "pitch_sequence") {
    return [...new Set([...drill.expected.pitchesMidi, ...fromStaff])];
  }
  return [...new Set(fromStaff)].length > 0
    ? [...new Set(fromStaff)]
    : [60, 62, 64, 65, 67];
}

export function PracticeScreen({
  instrument,
  session,
  feedback,
  busy,
  onPianoSubmit,
  onVoiceGrade,
}: Props) {
  const displayIndex = feedback?.drillIndex ?? session.index;
  const drill = session.planned[displayIndex];
  const progress = `${Math.min(displayIndex + 1, session.planned.length)} / ${session.planned.length}`;
  const showingFeedback = Boolean(feedback);

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Sightline</Text>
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
              palette={paletteForDrill(session, displayIndex)}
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
  brand: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: 1.2,
    textTransform: "uppercase",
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
    minHeight: 140,
  },
});
