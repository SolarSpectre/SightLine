import type { StaffDrawable, StaffLayout } from "./types";
import { staffStepToY } from "./layout";

/**
 * Flatten StaffLayout into drawable primitives.
 * StaffView must render every ledger/accidental/stem from this list so tests
 * can assert visible geometry without mounting React Native.
 */
export function buildStaffDrawables(layout: StaffLayout): StaffDrawable[] {
  const out: StaffDrawable[] = [];

  for (const line of layout.lines) {
    out.push({
      kind: "staffLine",
      y: line.y,
      x1: 12,
      x2: layout.width - 12,
    });
  }

  out.push({
    kind: "clef",
    clef: layout.clef,
    x: layout.clefX,
    y: layout.clefY,
  });

  for (const mark of layout.keyAccidentals) {
    out.push({
      kind: "keyAccidental",
      accidental: mark.kind,
      x: mark.x,
      y: mark.y,
    });
  }

  out.push({
    kind: "timeSignature",
    numerator: layout.timeSignature.numerator,
    denominator: layout.timeSignature.denominator,
    x: layout.timeSignature.x,
    y: layout.timeSignature.y,
  });

  for (const note of layout.notes) {
    for (const step of note.ledgerSteps) {
      const y = staffStepToY(step, layout.staffTop, layout.lineSpacing);
      out.push({
        kind: "ledger",
        x1: note.x - 10,
        x2: note.x + 10,
        y,
        eventIndex: note.eventIndex,
      });
    }

    if (note.accidental) {
      out.push({
        kind: "accidental",
        accidental: note.accidental,
        x: note.x - 16,
        y: note.y,
        eventIndex: note.eventIndex,
      });
    }

    if (note.isRest) {
      out.push({
        kind: "rest",
        x: note.x,
        y: note.y,
        eventIndex: note.eventIndex,
      });
      continue;
    }

    out.push({
      kind: "notehead",
      x: note.x,
      y: note.y,
      filled: note.filled,
      eventIndex: note.eventIndex,
    });

    if (note.stemDirection && note.stemEndY != null) {
      const stemX = note.stemDirection === "up" ? note.x + 7 : note.x - 7;
      out.push({
        kind: "stem",
        x: stemX,
        y1: note.y,
        y2: note.stemEndY,
        eventIndex: note.eventIndex,
      });
      if (note.flags > 0) {
        out.push({
          kind: "flag",
          x: stemX,
          y: note.stemEndY,
          count: note.flags,
          direction: note.stemDirection,
          eventIndex: note.eventIndex,
        });
      }
    }
  }

  for (const beam of layout.beams) {
    out.push({
      kind: "beam",
      x1: beam.x1,
      y1: beam.y1,
      x2: beam.x2,
      y2: beam.y2,
      groupId: beam.groupId,
    });
  }

  return out;
}
