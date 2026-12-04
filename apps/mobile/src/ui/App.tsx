import { useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { createAppServices } from "../application";
import type { Instrument } from "../domain";
import { initialPhase, type AppPhase } from "./phase";
import { HomeScreen } from "./screens/HomeScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { PracticeScreen } from "./screens/PracticeScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { colors } from "./theme";

const FEEDBACK_MS = 700;

export default function App() {
  const services = useMemo(() => createAppServices(), []);
  const [phase, setPhase] = useState<AppPhase>(initialPhase);
  const [busy, setBusy] = useState(false);

  const daily = services.ledger.today();
  const streak = services.ledger.streak();

  async function startSession(instrument: Instrument) {
    setBusy(true);
    try {
      const session = await services.engine.startSession({
        instrument,
        mode: "sight_reading",
        minutes: 3,
      });
      setPhase({ kind: "practice", instrument, session });
    } finally {
      setBusy(false);
    }
  }

  async function advanceAfterAttempt(
    instrument: Instrument,
    sessionAfter: ReturnType<typeof services.engine.current>,
  ) {
    if (!sessionAfter) {
      return;
    }
    const finished = sessionAfter.index >= sessionAfter.planned.length;
    if (!finished) {
      setPhase({
        kind: "practice",
        instrument,
        session: sessionAfter,
      });
      return;
    }
    const minutesBefore = services.ledger.today().completedMinutes;
    const completed = await services.engine.endSession();
    const minutesCredited =
      services.ledger.today().completedMinutes - minutesBefore;
    setPhase({
      kind: "summary",
      instrument,
      session: completed,
      minutes: minutesCredited,
    });
  }

  async function submitPiano(pitchesMidi: number[]) {
    if (phase.kind !== "practice" || busy) {
      return;
    }
    const drill = phase.session.planned[phase.session.index];
    if (!drill) {
      return;
    }
    setBusy(true);
    try {
      const session = await services.engine.submitAttempt({
        drillId: drill.drillId,
        result: "miss",
        raw: {
          kind: "midi",
          notes: pitchesMidi.map((pitchMidi, i) => ({
            pitchMidi,
            atMs: i * 120,
          })),
        },
      });
      const last = session.attempts[session.attempts.length - 1]!;
      setPhase({
        kind: "practice",
        instrument: phase.instrument,
        session,
        feedback: last.result,
      });
      await wait(FEEDBACK_MS);
      await advanceAfterAttempt(phase.instrument, session);
    } finally {
      setBusy(false);
    }
  }

  async function submitVoice(choice: "hit" | "miss") {
    if (phase.kind !== "practice" || busy) {
      return;
    }
    const drill = phase.session.planned[phase.session.index];
    if (!drill) {
      return;
    }
    setBusy(true);
    try {
      const session = await services.engine.submitAttempt({
        drillId: drill.drillId,
        result: choice,
        raw: { kind: "manual", choice },
      });
      const last = session.attempts[session.attempts.length - 1]!;
      setPhase({
        kind: "practice",
        instrument: phase.instrument,
        session,
        feedback: last.result,
      });
      await wait(FEEDBACK_MS);
      await advanceAfterAttempt(phase.instrument, session);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {phase.kind === "onboarding" ? (
        <OnboardingScreen
          onChoose={(instrument) =>
            setPhase({ kind: "home", instrument })
          }
        />
      ) : null}

      {phase.kind === "home" ? (
        <HomeScreen
          instrument={phase.instrument}
          daily={daily}
          streak={streak}
          onStart={() => {
            void startSession(phase.instrument);
          }}
          onSwitchInstrument={() => setPhase({ kind: "onboarding" })}
        />
      ) : null}

      {phase.kind === "practice" ? (
        <PracticeScreen
          instrument={phase.instrument}
          session={phase.session}
          feedback={phase.feedback}
          busy={busy}
          onPianoSubmit={(pitches) => {
            void submitPiano(pitches);
          }}
          onVoiceGrade={(choice) => {
            void submitVoice(choice);
          }}
        />
      ) : null}

      {phase.kind === "summary" ? (
        <SummaryScreen
          session={phase.session}
          minutes={phase.minutes}
          onDone={() =>
            setPhase({ kind: "home", instrument: phase.instrument })
          }
        />
      ) : null}

      {busy && phase.kind === "home" ? (
        <View style={styles.busyOverlay} pointerEvents="none">
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : null}
    </View>
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  busyOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.25)",
  },
});
