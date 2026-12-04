import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type {
  AppServices,
  BrowsedTracks,
  ImportTargets,
} from "../../application";
import {
  type SongSource,
  type SongTarget,
  type SpotifyPlaylistMeta,
  type SpotifyTrackMeta,
} from "../../domain";
import type { SpotifyPort } from "../../ports";
import { ProgressBar } from "../components/ProgressBar";
import {
  keyTempoLabel,
  songProgressLabel,
} from "../songs-display";
import {
  connectionAfterLibraryError,
  songsFailureNotice,
  type SongsNotice,
} from "../songs-load-failure";
import { colors, space } from "../theme";

type Props = {
  services: Pick<AppServices, "spotify" | "songs" | "importTargets">;
  busy: boolean;
  onPractice: (songTargetId: string) => void;
  onBack: () => void;
};

type Connection =
  | { kind: "checking" }
  | { kind: "disconnected" }
  | { kind: "connecting" }
  | { kind: "loading" }
  /** Authorized, but the first library load failed — Retry reloads. */
  | { kind: "failed" }
  | { kind: "connected"; playlists: SpotifyPlaylistMeta[] };

type Browse =
  | { kind: "idle" }
  | { kind: "loading"; source: SongSource }
  | { kind: "ready"; browsed: BrowsedTracks; picked: ReadonlySet<string> };

type Notice = SongsNotice;

export function SongsScreen({ services, busy, onPractice, onBack }: Props) {
  const { spotify, songs, importTargets } = services;
  const port = spotify.port;
  const isDemo = spotify.mode === "demo";
  const [targets, setTargets] = useState(() => songs.list());
  const [connection, setConnection] = useState<Connection>({
    kind: "checking",
  });
  const [browse, setBrowse] = useState<Browse>({ kind: "idle" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [canOpenInSpotify, setCanOpenInSpotify] = useState(false);
  /** True while authorize/disconnect is in flight — buttons stay disabled. */
  const [authBusy, setAuthBusy] = useState(false);
  const browseRequest = useRef(0);

  useEffect(() => {
    if (connection.kind !== "checking") {
      return;
    }
    let active = true;
    Promise.all([port.isAuthorized(), port.isPlaybackAvailable()]).then(
      ([authorized, playback]) => {
        if (active) {
          setCanOpenInSpotify(playback);
          setConnection({ kind: authorized ? "loading" : "disconnected" });
        }
      },
      (error: unknown) => {
        if (active) {
          setConnection({ kind: "disconnected" });
          setNotice(songsFailureNotice(error).notice);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [connection.kind, port]);

  useEffect(() => {
    if (connection.kind !== "loading") {
      return;
    }
    let active = true;
    loadLibrary(port, importTargets).then(
      ({ playlists, liked }) => {
        if (active) {
          setConnection({ kind: "connected", playlists });
          setBrowse({ kind: "ready", browsed: liked, picked: new Set() });
        }
      },
      (error: unknown) => {
        if (active) {
          const { notice: failure } = songsFailureNotice(error);
          setConnection({ kind: connectionAfterLibraryError(error) });
          setBrowse({ kind: "idle" });
          setNotice(failure);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [connection.kind, port, importTargets]);

  function showFailure(error: unknown) {
    const { signedOut, notice: failure } = songsFailureNotice(error);
    if (signedOut) {
      setConnection({ kind: "disconnected" });
      setBrowse({ kind: "idle" });
    }
    setNotice(failure);
  }

  function retryLibrary() {
    setNotice(null);
    setConnection({ kind: "loading" });
  }

  async function connect() {
    if (authBusy || busy) {
      return;
    }
    setNotice(null);
    setAuthBusy(true);
    setConnection({ kind: "connecting" });
    try {
      await port.authorize();
      setConnection({ kind: "loading" });
    } catch (error) {
      setConnection({ kind: "disconnected" });
      showFailure(error);
    } finally {
      setAuthBusy(false);
    }
  }

  async function disconnect() {
    if (authBusy || busy) {
      return;
    }
    browseRequest.current += 1;
    setNotice(null);
    setAuthBusy(true);
    try {
      await port.disconnect();
      setConnection({ kind: "disconnected" });
      setBrowse({ kind: "idle" });
    } catch (error) {
      setConnection({ kind: "disconnected" });
      setBrowse({ kind: "idle" });
      showFailure(error);
    } finally {
      setAuthBusy(false);
    }
  }

  async function openSource(source: SongSource) {
    const request = ++browseRequest.current;
    setNotice(null);
    setBrowse({ kind: "loading", source });
    try {
      const browsed = await importTargets.browse(source);
      if (request === browseRequest.current) {
        setBrowse({ kind: "ready", browsed, picked: new Set() });
      }
    } catch (error) {
      if (request === browseRequest.current) {
        setBrowse({ kind: "idle" });
        showFailure(error);
      }
    }
  }

  function togglePick(trackId: string) {
    setBrowse((current) => {
      if (current.kind !== "ready") {
        return current;
      }
      const picked = new Set(current.picked);
      if (!picked.delete(trackId)) {
        picked.add(trackId);
      }
      return { ...current, picked };
    });
  }

  function addPicked() {
    if (browse.kind !== "ready" || browse.picked.size === 0) {
      return;
    }
    const added = importTargets.importPicked(browse.browsed, [
      ...browse.picked,
    ]);
    setTargets(songs.list());
    setBrowse({ ...browse, picked: new Set() });
    setNotice({
      tone: "info",
      text: `Added ${added.length} ${added.length === 1 ? "song" : "songs"}. Tap Practice to start one.`,
    });
  }

  function openInSpotify(trackId: string) {
    port.play(trackId).catch(showFailure);
  }

  const importedIds = new Set(targets.map((t) => t.spotifyTrackId));
  const libraryName = isDemo ? "the demo library" : "Spotify";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to home"
        onPress={onBack}
        style={styles.back}
      >
        <Text style={styles.backText}>‹ Home</Text>
      </Pressable>

      <View style={styles.titleRow}>
        <Text style={styles.headline}>Songs</Text>
        {isDemo ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>Demo library</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.sub}>
        Pick songs to work toward. Every song session moves one closer to
        finished.
      </Text>

      {notice ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[
            styles.notice,
            notice.tone === "error" ? styles.noticeError : styles.noticeInfo,
          ]}
        >
          {notice.text}
        </Text>
      ) : null}

      <Text style={styles.section}>Finish these songs</Text>
      {targets.length === 0 ? (
        <Text style={styles.muted}>
          No songs yet. Add a few from {libraryName} below.
        </Text>
      ) : (
        targets.map((target) => (
          <SongTargetRow
            key={target.spotifyTrackId}
            target={target}
            busy={busy}
            canOpenInSpotify={canOpenInSpotify}
            onPractice={() => onPractice(target.spotifyTrackId)}
            onOpenInSpotify={() => openInSpotify(target.spotifyTrackId)}
          />
        ))
      )}

      <Text style={styles.section}>Add from {libraryName}</Text>
      {connection.kind === "disconnected" ? (
        <View style={styles.connectBox}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: authBusy || busy }}
            disabled={authBusy || busy}
            onPress={() => {
              void connect();
            }}
            style={({ pressed }) => [
              styles.cta,
              (authBusy || busy) && styles.ctaDisabled,
              pressed && !(authBusy || busy) && styles.pressed,
            ]}
          >
            <Text style={styles.ctaText}>
              {isDemo ? "Open demo library" : "Connect Spotify"}
            </Text>
          </Pressable>
          <Text style={styles.fine}>
            {isDemo
              ? "Sample songs, no Spotify account needed. Set EXPO_PUBLIC_SPOTIFY_CLIENT_ID to use your own library."
              : "Sightline reads titles, artists, and artwork. It never downloads audio."}
          </Text>
        </View>
      ) : null}

      {connection.kind === "checking" ||
      connection.kind === "connecting" ||
      connection.kind === "loading" ? (
        <View style={styles.waiting}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.muted}>
            {connection.kind === "connecting"
              ? "Waiting for Spotify…"
              : "Loading your library…"}
          </Text>
        </View>
      ) : null}

      {connection.kind === "failed" ? (
        <View style={styles.connectBox}>
          <Text style={styles.muted}>
            Could not load your library. Check the connection and try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading library"
            onPress={retryLibrary}
            style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
          >
            <Text style={styles.ctaText}>Retry</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: authBusy || busy }}
            disabled={authBusy || busy}
            onPress={() => {
              void disconnect();
            }}
            style={styles.link}
          >
            <Text style={styles.linkText}>
              {isDemo ? "Close demo library" : "Disconnect Spotify"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {connection.kind === "connected" ? (
        <View style={styles.library}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
          >
            <SourceChip
              label="Liked songs"
              selected={isSelected(browse, { kind: "liked" })}
              onPress={() => {
                void openSource({ kind: "liked" });
              }}
            />
            {connection.playlists.map((playlist) => (
              <SourceChip
                key={playlist.playlistId}
                label={`${playlist.name} · ${playlist.trackCount}`}
                selected={isSelected(browse, {
                  kind: "playlist",
                  playlistId: playlist.playlistId,
                })}
                onPress={() => {
                  void openSource({
                    kind: "playlist",
                    playlistId: playlist.playlistId,
                  });
                }}
              />
            ))}
          </ScrollView>

          {browse.kind === "loading" ? (
            <ActivityIndicator
              color={colors.accent}
              style={styles.browseSpinner}
            />
          ) : null}

          {browse.kind === "ready" ? (
            <>
              {browse.browsed.tracks.length === 0 ? (
                <Text style={styles.muted}>
                  No tracks here that Sightline can use.
                </Text>
              ) : (
                browse.browsed.tracks.map((track) => (
                  <PickRow
                    key={track.spotifyTrackId}
                    track={track}
                    imported={importedIds.has(track.spotifyTrackId)}
                    picked={browse.picked.has(track.spotifyTrackId)}
                    onToggle={() => togglePick(track.spotifyTrackId)}
                  />
                ))
              )}
              <Pressable
                accessibilityRole="button"
                disabled={browse.picked.size === 0}
                onPress={addPicked}
                style={({ pressed }) => [
                  styles.cta,
                  browse.picked.size === 0 && styles.ctaDisabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.ctaText}>
                  {browse.picked.size === 0
                    ? "Pick songs to add"
                    : `Add ${browse.picked.size} ${browse.picked.size === 1 ? "song" : "songs"}`}
                </Text>
              </Pressable>
            </>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: authBusy || busy }}
            disabled={authBusy || busy}
            onPress={() => {
              void disconnect();
            }}
            style={styles.link}
          >
            <Text style={styles.linkText}>
              {isDemo ? "Close demo library" : "Disconnect Spotify"}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

async function loadLibrary(port: SpotifyPort, importTargets: ImportTargets) {
  const [playlists, liked] = await Promise.all([
    port.listPlaylists(),
    importTargets.browse({ kind: "liked" }),
  ]);
  return { playlists, liked };
}

function isSelected(browse: Browse, source: SongSource): boolean {
  const current =
    browse.kind === "loading"
      ? browse.source
      : browse.kind === "ready"
        ? browse.browsed.source
        : null;
  if (!current || current.kind !== source.kind) {
    return false;
  }
  return (
    current.kind === "liked" ||
    (source.kind === "playlist" && current.playlistId === source.playlistId)
  );
}

function SongTargetRow({
  target,
  busy,
  canOpenInSpotify,
  onPractice,
  onOpenInSpotify,
}: {
  target: SongTarget;
  busy: boolean;
  canOpenInSpotify: boolean;
  onPractice: () => void;
  onOpenInSpotify: () => void;
}) {
  const details = keyTempoLabel(target);
  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Artwork track={target} />
        <View style={styles.trackText}>
          <Text style={styles.trackTitle} numberOfLines={1}>
            {target.title}
          </Text>
          <Text style={styles.trackMeta} numberOfLines={1}>
            {target.artists.join(", ")}
            {details ? ` · ${details}` : ""}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Practice ${target.title}`}
          disabled={busy}
          onPress={onPractice}
          style={({ pressed }) => [
            styles.practice,
            (pressed || busy) && styles.pressed,
          ]}
        >
          <Text style={styles.practiceText}>
            {target.practiceStatus === "finished" ? "Again" : "Practice"}
          </Text>
        </Pressable>
      </View>
      <ProgressBar ratio={target.completionRatio} />
      <View style={styles.cardBottom}>
        <Text
          style={[
            styles.progressLabel,
            target.practiceStatus === "finished" && styles.finished,
          ]}
        >
          {songProgressLabel(target)}
        </Text>
        {canOpenInSpotify ? (
          <Pressable accessibilityRole="link" onPress={onOpenInSpotify}>
            <Text style={styles.openLink}>Open in Spotify</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function PickRow({
  track,
  imported,
  picked,
  onToggle,
}: {
  track: SpotifyTrackMeta;
  imported: boolean;
  picked: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: imported || picked, disabled: imported }}
      accessibilityLabel={`${track.title} by ${track.artists.join(", ")}`}
      disabled={imported}
      onPress={onToggle}
      style={({ pressed }) => [styles.pickRow, pressed && styles.pressed]}
    >
      <View
        style={[styles.checkbox, (picked || imported) && styles.checkboxOn]}
      >
        {picked || imported ? <Text style={styles.checkmark}>✓</Text> : null}
      </View>
      <Artwork track={track} />
      <View style={styles.trackText}>
        <Text
          style={[styles.trackTitle, imported && styles.dimmed]}
          numberOfLines={1}
        >
          {track.title}
        </Text>
        <Text style={styles.trackMeta} numberOfLines={1}>
          {track.artists.join(", ")}
        </Text>
      </View>
      {imported ? <Text style={styles.addedTag}>Added</Text> : null}
    </Pressable>
  );
}

function SourceChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text
        style={[styles.chipText, selected && styles.chipTextSelected]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Artwork({
  track,
}: {
  track: Pick<SpotifyTrackMeta, "imageUrl" | "title">;
}) {
  if (track.imageUrl) {
    return (
      <Image
        source={{ uri: track.imageUrl }}
        style={styles.artwork}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return (
    <View style={[styles.artwork, styles.artworkPlaceholder]}>
      <Text style={styles.artworkGlyph}>♪</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: 56,
    paddingBottom: space.xl * 2,
    gap: space.md,
  },
  back: {
    alignSelf: "flex-start",
    paddingVertical: space.xs,
  },
  backText: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: "600",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  headline: {
    color: colors.text,
    fontSize: 34,
    fontWeight: "700",
  },
  badge: {
    borderWidth: 1,
    borderColor: colors.partial,
    borderRadius: 999,
    paddingHorizontal: space.sm,
    paddingVertical: 3,
  },
  badgeText: {
    color: colors.partial,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  sub: {
    color: colors.textMuted,
    fontSize: 15,
    lineHeight: 21,
  },
  notice: {
    borderRadius: 12,
    borderWidth: 1,
    padding: space.md,
    fontSize: 14,
    lineHeight: 20,
  },
  noticeError: {
    borderColor: colors.miss,
    color: colors.text,
    backgroundColor: "rgba(232,93,93,0.12)",
  },
  noticeInfo: {
    borderColor: colors.accentDim,
    color: colors.text,
    backgroundColor: "rgba(61,214,198,0.10)",
  },
  section: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 1,
    textTransform: "uppercase",
    marginTop: space.md,
  },
  muted: {
    color: colors.textMuted,
    fontSize: 15,
  },
  fine: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  connectBox: {
    gap: space.sm,
  },
  waiting: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.md,
  },
  library: {
    gap: space.sm,
  },
  chips: {
    gap: space.sm,
    paddingBottom: space.xs,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgElevated,
    borderRadius: 999,
    paddingHorizontal: space.md,
    paddingVertical: space.xs + 2,
    maxWidth: 240,
  },
  chipSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: "600",
  },
  chipTextSelected: {
    color: colors.text,
  },
  browseSpinner: {
    paddingVertical: space.lg,
  },
  card: {
    backgroundColor: colors.bgElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.sm,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  cardBottom: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  trackText: {
    flex: 1,
    minWidth: 0,
  },
  trackTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
  },
  trackMeta: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 2,
  },
  practice: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: space.md,
    paddingVertical: space.xs + 2,
  },
  practiceText: {
    color: "#06221f",
    fontSize: 14,
    fontWeight: "700",
  },
  progressLabel: {
    color: colors.textMuted,
    fontSize: 13,
  },
  finished: {
    color: colors.hit,
    fontWeight: "700",
  },
  openLink: {
    color: colors.hit,
    fontSize: 13,
    fontWeight: "600",
  },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxOn: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  checkmark: {
    color: "#06221f",
    fontSize: 13,
    fontWeight: "800",
  },
  dimmed: {
    color: colors.textMuted,
  },
  addedTag: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  artwork: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  artworkPlaceholder: {
    backgroundColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  artworkGlyph: {
    color: colors.textMuted,
    fontSize: 18,
  },
  cta: {
    marginTop: space.sm,
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: space.md,
    alignItems: "center",
  },
  ctaDisabled: {
    backgroundColor: colors.accentDim,
  },
  ctaText: {
    color: "#06221f",
    fontSize: 16,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.85,
  },
  link: {
    alignItems: "center",
    paddingVertical: space.sm,
  },
  linkText: {
    color: colors.textMuted,
    fontSize: 15,
  },
});
