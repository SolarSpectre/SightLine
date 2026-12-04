import type {
  DrillKind,
  DrillSpec,
  Instrument,
  SkillId,
} from "../domain";

export type Lesson = {
  id: string;
  title: string;
  skillIds: SkillId[];
  drillIds: string[];
};

export type PickDrillsQuery = {
  instrument: Instrument;
  skillFocus: SkillId[];
  count: number;
  difficultyBand: number;
  /**
   * When "mixed" (default), enforce ≥60% sight-reading.
   * When "sight_reading" / "theory", restrict to that kind.
   */
  plan?: DrillKind | "mixed";
};

/**
 * Lesson & drill definitions. Sole owner of static content lookup.
 * `pickDrills` / `listDrills` / `getDrill` return deep clones.
 */
export interface ContentCatalog {
  getLesson(id: string): Lesson;
  getDrill(id: string): DrillSpec | undefined;
  listDrills(): DrillSpec[];
  pickDrills(query: PickDrillsQuery): DrillSpec[];
}
