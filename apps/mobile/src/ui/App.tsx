import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import {
  createAppServices,
  createMemorySyncStore,
  isOnboardingComplete,
  markOnboardingComplete,
} from "../application";
import { createExpoSyncStore } from "../application/create-expo-sync-store";
import {
  createWebSyncStore,
  isWebPlatform,
} from "../application/create-web-sync-store";
import type { Instrument, PracticeMode, PracticeSession } from "../domain";
import type { SyncStore } from "../ports";
import { initialPhase, type AppPhase } from "./phase";
import { HomeScreen } from "./screens/HomeScreen";
import { OnboardingScreen } from "./screens/OnboardingScreen";
import { PracticeScreen } from "./screens/PracticeScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { homeSettleDeadline, isHomeSettling } from "./home-settle";
import { sessionMinutesCredited } from "./session-minutes";
import { colors } from "./theme";

const FEEDBACK_MS = 900;

function openAppSyncStore(): SyncStore {
  if (isWebPlatform()) {
    return createWebSyncStore();
  }
  try {
    return createExpoSyncStore();
  } catch {
    return createMemorySyncStore();
  }
}

export default function App() {
  const services = useMemo(
    () => createAppServices({ syncStore: openAppSyncStore() }),
    [],
  );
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

  async function startSession(instrument: Instrument, mode: PracticeMode) {
    if (isHomeSettling(homeSettleUntil.current) || !beginWork()) {
      return;
    }
    try {
      const session = await services.engine.startSession({
        instrument,
        mode,
        minutes: 3,
      });
      setPhase({ kind: "practice", instrument, session });
    } catch {
      // Ignore double-start / empty catalog races.
    } finally {
      endWork();
    }
  }

  async function exitPractice(instrument: Instrument) {
    if (!beginWork()) {
      return;
    }
    try {
      if (services.engine.current()) {
        await services.engine.endSession();
      }
      setPhase({ kind: "home", instrument });
    } catch {
      setPhase({ kind: "home", instrument });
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
          onExit={() => {
            void exitPractice(phase.instrument);
          }}
        />
      ) : null}

      {phase.kind === "summary" ? (
        <SummaryScreen
          session={phase.session}
          minutes={phase.minutes}
          onDone={() => {
            homeSettleUntil.current = homeSettleDeadline();
            setPhase({ kind: "home", instrument: phase.instrument });
          }}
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
