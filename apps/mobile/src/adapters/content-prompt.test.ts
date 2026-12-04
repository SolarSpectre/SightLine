import { describe, expect, it } from "vitest";
import { loadContentPackV1 } from "./load-content-pack";

/** Pitch letters / spelled sequences that would let learners skip reading. */
const PITCH_LEAK =
  /\b[A-G](?:♯|#|b|♭)?\d?\b|[A-G](?:♯|#|b|♭)?\s*[–-]\s*[A-G]/;

describe("content pack prompts", () => {
  it("does not spell pitch names in sight-reading prompts", () => {
    const pack = loadContentPackV1();
    const leaks = pack.drills
      .filter((d) => d.kind === "sight_reading")
      .filter((d) => PITCH_LEAK.test(d.prompt))
      .map((d) => `${d.drillId}: ${d.prompt}`);
    expect(leaks).toEqual([]);
  });
});
