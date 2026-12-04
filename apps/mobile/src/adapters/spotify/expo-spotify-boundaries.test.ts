import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeCompleteAuthSession = vi.fn();
const openAuthSessionAsync = vi.fn();
const getRandomBytesAsync = vi.fn();
const digest = vi.fn();

vi.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: (...args: unknown[]) =>
    maybeCompleteAuthSession(...args),
  openAuthSessionAsync: (...args: unknown[]) => openAuthSessionAsync(...args),
}));

vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: (...args: unknown[]) => getRandomBytesAsync(...args),
  digest: (...args: unknown[]) => digest(...args),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  Linking: { openURL: vi.fn() },
}));

describe("createExpoSpotifyPort boundaries", () => {
  beforeEach(() => {
    maybeCompleteAuthSession.mockReset();
    openAuthSessionAsync.mockReset();
    getRandomBytesAsync.mockReset();
    digest.mockReset();
    vi.stubGlobal("window", {
      location: { origin: "http://127.0.0.1:8081" },
    });
    vi.resetModules();
  });

  it("swallows maybeCompleteAuthSession ERR_WEB_BROWSER_REDIRECT on mount", async () => {
    maybeCompleteAuthSession.mockImplementation(() => {
      const error = new Error("No parent window");
      (error as { code?: string }).code = "ERR_WEB_BROWSER_REDIRECT";
      throw error;
    });

    const { createExpoSpotifyPort } = await import("./expo-spotify");
    expect(() =>
      createExpoSpotifyPort({
        clientId: "client-123",
        redirectUri: "http://127.0.0.1:8081/spotify-auth",
      }),
    ).not.toThrow();
    expect(maybeCompleteAuthSession).toHaveBeenCalled();
  });

  it("maps expo-crypto failures to SpotifyError unavailable", async () => {
    maybeCompleteAuthSession.mockReturnValue(undefined);
    getRandomBytesAsync.mockRejectedValue(new Error("no entropy"));

    const { createExpoSpotifyPort } = await import("./expo-spotify");
    const { isSpotifyError } = await import("../../domain");
    const port = createExpoSpotifyPort({
      clientId: "client-123",
      redirectUri: "http://127.0.0.1:8081/spotify-auth",
    });

    await expect(port.authorize()).rejects.toSatisfy(
      (error: unknown) =>
        isSpotifyError(error) && error.failure.kind === "unavailable",
    );
  });
});
