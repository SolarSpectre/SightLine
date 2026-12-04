import { describe, expect, it } from "vitest";
import { sessionMinutesCredited } from "./session-minutes";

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
