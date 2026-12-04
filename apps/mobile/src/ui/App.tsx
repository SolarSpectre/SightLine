import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import {
  isOnboardingComplete,
  markOnboardingComplete,
} from "../application";
import { createExpoAppServices } from "../application/create-expo-app-services";
import type { Instrument, PracticeMode, PracticeSession } from "../domain";
import { initialPhase, type AppPhase } from "./phase";
import { HomeScreen } from "./screens/HomeScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { PracticeScreen } from "./screens/PracticeScreen";
import { SongsScreen } from "./screens/SongsScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { homeSettleDeadline, isHomeSettling } from "./home-settle";
import { sessionMinutesCredited } from "./session-minutes";
import { colors } from "./theme";

const FEEDBACK_MS = 900;

export default function App() {
  const services = useMemo(() => createExpoAppServices(), []);
  const [phase, setPhase] = useState<AppPhase>(() => {
    if (isOnboardingComplete(services.sync)) {
      return {
        kind: "home",
        instrument: services.learner.get().instrument,
      };
    }
    return initialPhase();
  });
  const [busy, setBusy] = useState(false);
  /** Sync lock — React state alone cannot stop same-frame double taps. */
  const inFlight = useRef(false);
  /** Blocks Start after Summary→Home so the same tap region cannot restart. */
  const homeSettleUntil = useRef(0);

  const daily = services.ledger.today();
  const streak = services.ledger.streak();

  function beginWork(): boolean {
    if (inFlight.current) {
      return false;
    }
    inFlight.current = true;
    setBusy(true);
    return true;
  }

  function endWork(): void {
    inFlight.current = false;
    setBusy(false);
  }

  /** Where a finished or abandoned session returns: its song's list, or home. */
  function afterSessionPhase(
    instrument: Instrument,
    session: PracticeSession,
  ): AppPhase {
    return session.songTargetId
      ? { kind: "songs", instrument }
      : { kind: "home", instrument };
  }

  async function startSession(
    instrument: Instrument,
    mode: PracticeMode,
    songTargetId?: string,
  ) {
    if (isHomeSettling(homeSettleUntil.current) || !beginWork()) {
      return;
    }
    try {
      const session = await services.engine.startSession({
        instrument,
        mode,
        songTargetId,
        minutes: 3,
      });
      setPhase({ kind: "practice", instrument, session });
    } catch {
      // Ignore double-start / empty catalog races.
    } finally {
      endWork();
    }
  }

  async function exitPractice(
    instrument: Instrument,
    session: PracticeSession,
  ) {
    if (!beginWork()) {
      return;
    }
    try {
      if (services.engine.current()) {
        await services.engine.endSession();
      }
      setPhase(afterSessionPhase(instrument, session));
    } catch {
      setPhase(afterSessionPhase(instrument, session));
    } finally {
      endWork();
    }
  }

  async function finishSession(instrument: Instrument) {
    const before = services.ledger.today();
    const completed = await services.engine.endSession();
    const after = services.ledger.today();
    setPhase({
      kind: "summary",
      instrument,
      session: completed,
      minutes: sessionMinutesCredited(before, after),
    });
  }

  async function afterFeedback(
    instrument: Instrument,
    sessionAfter: PracticeSession,
  ) {
    const finished = sessionAfter.index >= sessionAfter.planned.length;
    if (finished) {
      await finishSession(instrument);
      return;
    }
    setPhase({
      kind: "practice",
      instrument,
      session: sessionAfter,
    });
  }

  async function submitPiano(pitchesMidi: number[]) {
    if (phase.kind !== "practice" || phase.feedback || !beginWork()) {
      return;
    }
    const answeredIndex = phase.session.index;
    const drill = phase.session.planned[answeredIndex];
    if (!drill) {
      endWork();
      return;
    }
    const instrument = phase.instrument;
    let session: PracticeSession;
    try {
      session = await services.engine.submitAttempt({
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
    } catch {
      endWork();
      return;
    }
    const last = session.attempts[session.attempts.length - 1]!;
    setPhase({
      kind: "practice",
      instrument,
      session,
      feedback: { result: last.result, drillIndex: answeredIndex },
    });
    endWork();
    await wait(FEEDBACK_MS);
    if (!beginWork()) {
      return;
    }
    try {
      await afterFeedback(instrument, session);
    } catch {
      // Ignore endSession races.
    } finally {
      endWork();
    }
  }

  async function submitVoice(choice: "hit" | "miss") {
    if (phase.kind !== "practice" || phase.feedback || !beginWork()) {
      return;
    }
    const answeredIndex = phase.session.index;
    const drill = phase.session.planned[answeredIndex];
    if (!drill) {
      endWork();
      return;
    }
    const instrument = phase.instrument;
    let session: PracticeSession;
    try {
      session = await services.engine.submitAttempt({
        drillId: drill.drillId,
        result: choice,
        raw: { kind: "manual", choice },
      });
    } catch {
      endWork();
      return;
    }
    const last = session.attempts[session.attempts.length - 1]!;
    setPhase({
      kind: "practice",
      instrument,
      session,
      feedback: { result: last.result, drillIndex: answeredIndex },
    });
    endWork();
    await wait(FEEDBACK_MS);
    if (!beginWork()) {
      return;
    }
    try {
      await afterFeedback(instrument, session);
    } catch {
      // Ignore endSession races.
    } finally {
      endWork();
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {phase.kind === "onboarding" ? (
        <OnboardingScreen
          onChoose={(instrument) => {
            services.learner.setInstrument(instrument);
            services.sync.cacheSet("learnerProfile", services.learner.get());
            markOnboardingComplete(services.sync);
            setPhase({ kind: "home", instrument });
          }}
        />
      ) : null}

      {phase.kind === "home" ? (
        <HomeScreen
          instrument={phase.instrument}
          daily={daily}
          streak={streak}
          busy={busy}
          onStartSightReading={() => {
            void startSession(phase.instrument, "sight_reading");
          }}
          onStartTheory={() => {
            void startSession(phase.instrument, "theory");
          }}
          onOpenSongs={() =>
            setPhase({ kind: "songs", instrument: phase.instrument })
          }
          onSwitchInstrument={() => setPhase({ kind: "onboarding" })}
        />
      ) : null}

      {phase.kind === "songs" ? (
        <SongsScreen
          services={services}
          busy={busy}
          onPractice={(songTargetId) => {
            void startSession(phase.instrument, "song_linked", songTargetId);
          }}
          onBack={() =>
            setPhase({ kind: "home", instrument: phase.instrument })
          }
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
          onExit={() => {
            void exitPractice(phase.instrument, phase.session);
          }}
        />
      ) : null}

      {phase.kind === "summary" ? (
        <SummaryScreen
          session={phase.session}
          minutes={phase.minutes}
          song={
            phase.session.songTargetId
              ? services.songs.get(phase.session.songTargetId)
              : undefined
          }
          onDone={() => {
            homeSettleUntil.current = homeSettleDeadline();
            setPhase(afterSessionPhase(phase.instrument, phase.session));
          }}
        />
      ) : null}

      {busy && (phase.kind === "home" || phase.kind === "songs") ? (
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
