import { describe, expect, it } from "vitest";
import {
  HOME_SETTLE_MS,
  homeSettleDeadline,
  isHomeSettling,
} from "./home-settle";

describe("home settle after Summary Back to home", () => {
  it("blocks Start during the settle window", () => {
    const now = 1_000_000;
    const until = homeSettleDeadline(now);
    expect(until - now).toBe(HOME_SETTLE_MS);
    expect(isHomeSettling(until, now + 100)).toBe(true);
    expect(isHomeSettling(until, now + HOME_SETTLE_MS)).toBe(false);
  });
});
