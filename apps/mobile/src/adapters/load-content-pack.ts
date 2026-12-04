import type { ContentPack } from "./in-memory-content-catalog";
import type { Lesson } from "../ports";
import {
  ALL_KNOWN_SKILLS,
  DEFAULT_CLEF,
  asSkillId,
  cloneDrillSpec,
  deepFreeze,
  expectedMatchesStaff,
  notationFillsBars,
  type AnswerModel,
  type Clef,
  type DrillKind,
  type DrillSpec,
  type Instrument,
  type NotationEvent,
  type NotationSnippet,
} from "../domain";
import packJson from "../../content/v1/pack.json";

/** Comfortable piano treble reading band (C4–C6). */
export const PIANO_MIDI_MIN = 60;
export const PIANO_MIDI_MAX = 84;

/** Comfortable voice treble reading band (B3–E5). */
export const VOICE_MIDI_MIN = 59;
export const VOICE_MIDI_MAX = 76;

const KNOWN_SKILL_SET = new Set(ALL_KNOWN_SKILLS.map(String));

type RawEvent = {
  pitchMidi?: unknown;
  durationBeats?: unknown;
  startBeat?: unknown;
};

type RawDrill = {
  drillId?: unknown;
  skillIds?: unknown;
  instrument?: unknown;
  kind?: unknown;
  targetElo?: unknown;
  prompt?: unknown;
  notation?: unknown;
  expected?: unknown;
};

type RawLesson = {
  id?: unknown;
  title?: unknown;
  skillIds?: unknown;
  drillIds?: unknown;
};

let frozenModulePack: ContentPack | null = null;

/** Load and validate the MVP v1 content pack from JSON. */
export function loadContentPackV1(
  raw: unknown = packJson,
): ContentPack {
  // Reuse the frozen module singleton for the default import path.
  if (raw === packJson && frozenModulePack) {
    return clonePack(frozenModulePack);
  }

  const pack = parsePack(raw);

  if (raw === packJson) {
    frozenModulePack = deepFreeze(clonePack(pack));
    return clonePack(frozenModulePack);
  }

  return pack;
}

export function countByKind(pack: ContentPack): {
  sightReading: number;
  theory: number;
} {
  return {
    sightReading: pack.drills.filter((d) => d.kind === "sight_reading").length,
    theory: pack.drills.filter((d) => d.kind === "theory").length,
  };
}

function parsePack(raw: unknown): ContentPack {
  if (!isRecord(raw)) {
    throw new Error("content pack must be an object");
  }
  const contentVersion = raw.contentVersion;
  if (typeof contentVersion !== "string" || contentVersion.length === 0) {
    throw new Error("content pack missing contentVersion");
  }
  if (!Array.isArray(raw.drills) || raw.drills.length === 0) {
    throw new Error("content pack has no drills");
  }
  if (!Array.isArray(raw.lessons)) {
    throw new Error("content pack lessons must be an array");
  }

  const drillIds = new Set<string>();
  const drills: DrillSpec[] = raw.drills.map((item, index) => {
    const drill = parseDrill(item, index);
    if (drillIds.has(drill.drillId)) {
      throw new Error(`Duplicate drill id: ${drill.drillId}`);
    }
    drillIds.add(drill.drillId);
    return drill;
  });

  const lessons: Lesson[] = raw.lessons.map((item, index) =>
    parseLesson(item, index, drillIds),
  );

  return { contentVersion, lessons, drills };
}

function parseLesson(
  raw: unknown,
  index: number,
  knownDrillIds: ReadonlySet<string>,
): Lesson {
  if (!isRecord(raw)) {
    throw new Error(`Lesson at index ${index} must be an object`);
  }
  const lesson = raw as RawLesson;
  if (typeof lesson.id !== "string" || lesson.id.length === 0) {
    throw new Error(`Lesson at index ${index} missing id`);
  }
  if (typeof lesson.title !== "string" || lesson.title.length === 0) {
    throw new Error(`Lesson ${lesson.id} missing title`);
  }
  if (!Array.isArray(lesson.skillIds) || !Array.isArray(lesson.drillIds)) {
    throw new Error(`Lesson ${lesson.id} missing skillIds/drillIds`);
  }

  const skillIds = lesson.skillIds.map((id, i) =>
    parseKnownSkillId(id, `Lesson ${lesson.id} skillIds[${i}]`),
  );
  const drillIds = lesson.drillIds.map((id, i) => {
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`Lesson ${lesson.id} drillIds[${i}] invalid`);
    }
    if (!knownDrillIds.has(id)) {
      throw new Error(`Lesson ${lesson.id} references unknown drill ${id}`);
    }
    return id;
  });

  return { id: lesson.id, title: lesson.title, skillIds, drillIds };
}

function parseDrill(raw: unknown, index: number): DrillSpec {
  if (!isRecord(raw)) {
    throw new Error(`Drill at index ${index} must be an object`);
  }
  const drill = raw as RawDrill;
  if (typeof drill.drillId !== "string" || drill.drillId.length === 0) {
    throw new Error(`Drill at index ${index} missing drillId`);
  }
  const drillId = drill.drillId;

  if (drill.kind !== "sight_reading" && drill.kind !== "theory") {
    throw new Error(`Drill ${drillId} has invalid kind`);
  }
  const kind = drill.kind as DrillKind;

  if (drill.instrument !== "piano" && drill.instrument !== "voice") {
    throw new Error(`Drill ${drillId} has invalid instrument`);
  }
  const instrument = drill.instrument as Instrument;

  if (typeof drill.targetElo !== "number" || !Number.isFinite(drill.targetElo)) {
    throw new Error(`Drill ${drillId} targetElo must be a finite number`);
  }
  if (typeof drill.prompt !== "string" || drill.prompt.length === 0) {
    throw new Error(`Drill ${drillId} missing prompt`);
  }
  if (!Array.isArray(drill.skillIds) || drill.skillIds.length === 0) {
    throw new Error(`Drill ${drillId} missing skillIds`);
  }

  const skillIds = drill.skillIds.map((id, i) =>
    parseKnownSkillId(id, `Drill ${drillId} skillIds[${i}]`),
  );
  const notation = parseNotation(drill.notation, drillId, instrument);
  const expected = parseExpected(drill.expected, drillId);

  if (!notationFillsBars(notation)) {
    throw new Error(
      `Drill ${drillId} notation span does not fill whole bars for its time signature`,
    );
  }
  if (!expectedMatchesStaff(expected, notation)) {
    throw new Error(
      `Drill ${drillId} expected pitch sequence does not match staff pitches`,
    );
  }

  return {
    drillId,
    skillIds,
    instrument,
    kind,
    targetElo: drill.targetElo,
    prompt: drill.prompt,
    notation,
    expected,
  };
}

function parseNotation(
  raw: unknown,
  drillId: string,
  instrument: Instrument,
): NotationSnippet {
  if (!isRecord(raw)) {
    throw new Error(`Drill ${drillId} missing notation`);
  }
  if (raw.clef !== DEFAULT_CLEF) {
    throw new Error(
      `Drill ${drillId} clef must be "${DEFAULT_CLEF}" (got ${String(raw.clef)})`,
    );
  }
  const clef = raw.clef as Clef;
  if (typeof raw.keySignature !== "number" || !Number.isFinite(raw.keySignature)) {
    throw new Error(`Drill ${drillId} keySignature must be a number`);
  }
  if (!isRecord(raw.timeSignature)) {
    throw new Error(`Drill ${drillId} missing timeSignature`);
  }
  const numerator = raw.timeSignature.numerator;
  const denominator = raw.timeSignature.denominator;
  if (
    typeof numerator !== "number" ||
    typeof denominator !== "number" ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    numerator <= 0 ||
    denominator <= 0
  ) {
    throw new Error(`Drill ${drillId} has invalid timeSignature`);
  }
  if (!Array.isArray(raw.events) || raw.events.length === 0) {
    throw new Error(`Drill ${drillId} notation has no events`);
  }

  const tempoBpm =
    raw.tempoBpm === undefined
      ? undefined
      : typeof raw.tempoBpm === "number" &&
          Number.isFinite(raw.tempoBpm) &&
          raw.tempoBpm > 0
        ? raw.tempoBpm
        : (() => {
            throw new Error(`Drill ${drillId} tempoBpm must be a positive number`);
          })();

  const events = raw.events.map((item, i) =>
    parseEvent(item, drillId, i, instrument),
  );

  return {
    clef,
    keySignature: raw.keySignature,
    timeSignature: { numerator, denominator },
    tempoBpm,
    events,
  };
}

function parseEvent(
  raw: unknown,
  drillId: string,
  index: number,
  instrument: Instrument,
): NotationEvent {
  if (!isRecord(raw)) {
    throw new Error(`Drill ${drillId} event[${index}] must be an object`);
  }
  const event = raw as RawEvent;
  if (
    typeof event.durationBeats !== "number" ||
    !Number.isFinite(event.durationBeats) ||
    event.durationBeats <= 0
  ) {
    throw new Error(
      `Drill ${drillId} event[${index}] durationBeats must be a positive number`,
    );
  }
  if (
    typeof event.startBeat !== "number" ||
    !Number.isFinite(event.startBeat) ||
    event.startBeat < 0
  ) {
    throw new Error(
      `Drill ${drillId} event[${index}] startBeat must be a non-negative number`,
    );
  }

  if (event.pitchMidi === undefined) {
    return {
      durationBeats: event.durationBeats,
      startBeat: event.startBeat,
    };
  }
  if (
    typeof event.pitchMidi !== "number" ||
    !Number.isFinite(event.pitchMidi) ||
    !Number.isInteger(event.pitchMidi)
  ) {
    throw new Error(
      `Drill ${drillId} event[${index}] pitchMidi must be an integer`,
    );
  }

  const { min, max } =
    instrument === "piano"
      ? { min: PIANO_MIDI_MIN, max: PIANO_MIDI_MAX }
      : { min: VOICE_MIDI_MIN, max: VOICE_MIDI_MAX };
  if (event.pitchMidi < min || event.pitchMidi > max) {
    throw new Error(
      `Drill ${drillId} event[${index}] pitchMidi ${event.pitchMidi} outside ${instrument} range ${min}-${max}`,
    );
  }

  return {
    pitchMidi: event.pitchMidi,
    durationBeats: event.durationBeats,
    startBeat: event.startBeat,
  };
}

function parseExpected(raw: unknown, drillId: string): AnswerModel {
  if (!isRecord(raw) || typeof raw.kind !== "string") {
    throw new Error(`Drill ${drillId} missing expected answer`);
  }
  switch (raw.kind) {
    case "pitch_sequence": {
      if (!Array.isArray(raw.pitchesMidi) || raw.pitchesMidi.length === 0) {
        throw new Error(`Drill ${drillId} expected.pitchesMidi invalid`);
      }
      if (
        !raw.pitchesMidi.every(
          (p) => typeof p === "number" && Number.isInteger(p),
        )
      ) {
        throw new Error(`Drill ${drillId} expected.pitchesMidi must be integers`);
      }
      return {
        kind: "pitch_sequence",
        pitchesMidi: [...(raw.pitchesMidi as number[])],
      };
    }
    case "interval": {
      if (typeof raw.semitones !== "number" || !Number.isFinite(raw.semitones)) {
        throw new Error(`Drill ${drillId} expected.semitones invalid`);
      }
      return { kind: "interval", semitones: raw.semitones };
    }
    case "rhythm": {
      if (
        !Array.isArray(raw.durationsBeats) ||
        raw.durationsBeats.length === 0 ||
        !raw.durationsBeats.every(
          (d) => typeof d === "number" && Number.isFinite(d) && d > 0,
        )
      ) {
        throw new Error(`Drill ${drillId} expected.durationsBeats invalid`);
      }
      return {
        kind: "rhythm",
        durationsBeats: [...(raw.durationsBeats as number[])],
      };
    }
    case "self_grade":
      return { kind: "self_grade" };
    default:
      throw new Error(`Drill ${drillId} has unknown expected.kind`);
  }
}

function parseKnownSkillId(raw: unknown, label: string) {
  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (!KNOWN_SKILL_SET.has(raw)) {
    throw new Error(`${label} unknown skill "${raw}"`);
  }
  return asSkillId(raw);
}

function clonePack(pack: ContentPack): ContentPack {
  return {
    contentVersion: pack.contentVersion,
    lessons: pack.lessons.map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      skillIds: [...lesson.skillIds],
      drillIds: [...lesson.drillIds],
    })),
    drills: pack.drills.map(cloneDrillSpec),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
