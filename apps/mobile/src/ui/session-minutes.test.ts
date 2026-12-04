import { describe, expect, it } from "vitest";
import {
  formatMinutesLeft,
  formatPracticeMinutes,
  sessionMinutesCredited,
} from "./session-minutes";

describe("sessionMinutesCredited", () => {
  it("returns the same-day delta", () => {
    expect(
      sessionMinutesCredited(
        {
          date: "2026-12-01",
          goalMinutes: 15,
          completedMinutes: 10,
          met: false,
        },
        {
          date: "2026-12-01",
          goalMinutes: 15,
          completedMinutes: 11,
          met: false,
        },
      ),
    ).toBe(1);
  });

  it("never returns negative minutes when the day rolls mid-finish", () => {
    expect(
      sessionMinutesCredited(
        {
          date: "2026-12-01",
          goalMinutes: 15,
          completedMinutes: 10,
          met: false,
        },
        {
          date: "2026-12-02",
          goalMinutes: 15,
          completedMinutes: 1,
          met: false,
        },
      ),
    ).toBe(1);
  });
});

describe("formatPracticeMinutes / formatMinutesLeft", () => {
  it("does not dump raw floats into the Home goal dial", () => {
    expect(formatMinutesLeft(14.883966666666666)).toBe("14.9");
    expect(formatMinutesLeft(14.912783333333334)).toBe("14.9");
    expect(formatMinutesLeft(15)).toBe("15");
    expect(formatMinutesLeft(0)).toBe("0");
  });

  it("formats credited session time for Summary", () => {
    expect(formatPracticeMinutes(5 / 60)).toBe("5s");
    expect(formatPracticeMinutes(1)).toBe("1 min");
    expect(formatPracticeMinutes(1.25)).toBe("1.3 min");
  });
});
