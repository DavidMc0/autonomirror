/** File extensions the page offers to play, and the type to serve them as. Only m4a while the player is on trial. */
const AUDIO_TYPES: Record<string, string> = {
  m4a: "audio/mp4",
};

/** The audio type for a file name, or undefined if the page doesn't play it. */
export function audioTypeFor(name: string): string | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  return ext !== undefined && Object.hasOwn(AUDIO_TYPES, ext) ? AUDIO_TYPES[ext] : undefined;
}

/**
 * The network doesn't store a content type, so the SDK's stream URL has a generic one,
 * which some browsers refuse to play. The stream worker serves whatever `type` says.
 */
export function withStreamType(streamUrl: string, type: string): string {
  const url = new URL(streamUrl);
  url.searchParams.set("type", type);
  return url.href;
}

/** "0:07", "12:34", "1:02:03". */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
