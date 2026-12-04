import type { ContentPack, ContentPackDrill } from "./in-memory-content-catalog";
import type { Lesson } from "../ports";
import { asSkillId, type AnswerModel, type Instrument, type NotationSnippet } from "../domain";
import packJson from "../../content/v1/pack.json";

type RawDrill = {
  drillId: string;
  skillIds: string[];
  instrument: Instrument;
  kind: "sight_reading" | "theory";
  targetElo: number;
  prompt: string;
  notation: NotationSnippet;
  expected: AnswerModel;
};

type RawPack = {
  contentVersion: string;
  lessons: {
    id: string;
    title: string;
    skillIds: string[];
    drillIds: string[];
  }[];
  drills: RawDrill[];
};

/** Load and validate the MVP v1 content pack from JSON. */
export function loadContentPackV1(
  raw: RawPack = packJson as RawPack,
): ContentPack {
  if (!raw.contentVersion) {
    throw new Error("content pack missing contentVersion");
  }
  if (!Array.isArray(raw.drills) || raw.drills.length === 0) {
    throw new Error("content pack has no drills");
  }

  const lessons: Lesson[] = raw.lessons.map((lesson) => ({
    id: lesson.id,
    title: lesson.title,
    skillIds: lesson.skillIds.map(asSkillId),
    drillIds: [...lesson.drillIds],
  }));

  const drills: ContentPackDrill[] = raw.drills.map((drill) => {
    if (drill.kind !== "sight_reading" && drill.kind !== "theory") {
      throw new Error(`Drill ${drill.drillId} has invalid kind`);
    }
    if (drill.instrument !== "piano" && drill.instrument !== "voice") {
      throw new Error(`Drill ${drill.drillId} has invalid instrument`);
    }
    if (!drill.notation?.clef) {
      throw new Error(`Drill ${drill.drillId} missing notation`);
    }
    return {
      drillId: drill.drillId,
      skillIds: drill.skillIds.map(asSkillId),
      instrument: drill.instrument,
      kind: drill.kind,
      targetElo: drill.targetElo,
      prompt: drill.prompt,
      notation: {
        clef: drill.notation.clef,
        keySignature: drill.notation.keySignature,
        timeSignature: { ...drill.notation.timeSignature },
        tempoBpm: drill.notation.tempoBpm,
        events: drill.notation.events.map((e) => ({ ...e })),
      },
      expected: { ...drill.expected },
    };
  });

  return {
    contentVersion: raw.contentVersion,
    lessons,
    drills,
  };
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
