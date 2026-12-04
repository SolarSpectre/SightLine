import type { DrillSpec, Instrument, SkillId } from "../domain";

export type Lesson = {
  id: string;
  title: string;
  skillIds: SkillId[];
  drillIds: string[];
};

export interface ContentCatalog {
  getLesson(id: string): Lesson;
  pickDrills(query: {
    instrument: Instrument;
    skillFocus: SkillId[];
    count: number;
    difficultyBand: number;
  }): DrillSpec[];
}
