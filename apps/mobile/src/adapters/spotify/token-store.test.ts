import { describe, expect, it } from "vitest";
import { parseStoredTokens } from "./token-store";

describe("parseStoredTokens", () => {
  it("accepts a complete non-empty token blob", () => {
    expect(
      parseStoredTokens(
        JSON.stringify({
          accessToken: "a",
          refreshToken: "r",
          expiresAtMs: 1_700_000_000_000,
        }),
      ),
    ).toEqual({
      accessToken: "a",
      refreshToken: "r",
      expiresAtMs: 1_700_000_000_000,
    });
  });

  it("rejects empty access or refresh tokens", () => {
    expect(
      parseStoredTokens(
        JSON.stringify({
          accessToken: "",
          refreshToken: "r",
          expiresAtMs: 1,
        }),
      ),
    ).toBeNull();
    expect(
      parseStoredTokens(
        JSON.stringify({
          accessToken: "a",
          refreshToken: "",
          expiresAtMs: 1,
        }),
      ),
    ).toBeNull();
  });

  it("rejects non-finite expiresAtMs and corrupt JSON", () => {
    expect(
      parseStoredTokens(
        JSON.stringify({
          accessToken: "a",
          refreshToken: "r",
          expiresAtMs: Number.NaN,
        }),
      ),
    ).toBeNull();
    expect(parseStoredTokens("{not-json")).toBeNull();
    expect(parseStoredTokens(null)).toBeNull();
  });
});
