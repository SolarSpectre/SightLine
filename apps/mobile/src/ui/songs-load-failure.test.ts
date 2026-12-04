import { describe, expect, it } from "vitest";
import { SpotifyError } from "../domain";
import {
  connectionAfterLibraryError,
  songsFailureNotice,
} from "./songs-load-failure";

describe("songsFailureNotice", () => {
  it("maps unexpected errors to a retry notice without throwing", () => {
    const result = songsFailureNotice(new TypeError("SecureStore exploded"));
    expect(result.signedOut).toBe(false);
    expect(result.notice).toEqual({
      tone: "error",
      text: "Something went wrong loading Spotify. Try again.",
    });
    expect(connectionAfterLibraryError(new TypeError("x"))).toBe("failed");
  });

  it("treats not_authorized as signed out so Songs leaves the spinner", () => {
    const error = new SpotifyError({ kind: "not_authorized" });
    expect(songsFailureNotice(error).signedOut).toBe(true);
    expect(connectionAfterLibraryError(error)).toBe("disconnected");
  });

  it("keeps authorized Spotify failures on the Retry path", () => {
    const error = new SpotifyError({ kind: "network" });
    expect(connectionAfterLibraryError(error)).toBe("failed");
    expect(songsFailureNotice(error).notice?.tone).toBe("error");
  });
});
