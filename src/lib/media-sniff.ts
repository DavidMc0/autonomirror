/** Detect audio/video containers from their first bytes, for /speech/. */

export interface MediaKind {
  /** Container name for messages. */
  container: string;
  /** MIME type to give the player. */
  mime: string;
  kind: "audio" | "video";
  /** Can be decoded chunk by chunk with WebCodecs (MP4 family). */
  chunked: boolean;
}

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

/** Identify a media file from its magic bytes, or null if it isn't a supported audio/video file. */
export function sniffMedia(b: Uint8Array, name?: string): MediaKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1].toLowerCase();
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") {
    return { container: "WAV", mime: "audio/wav", kind: "audio", chunked: false };
  }
  if (b.length >= 4 && ascii(b, 0, 4) === "fLaC") return { container: "FLAC", mime: "audio/flac", kind: "audio", chunked: false };
  if (b.length >= 4 && ascii(b, 0, 4) === "OggS") {
    const video = ext === "ogv";
    return { container: "Ogg", mime: video ? "video/ogg" : "audio/ogg", kind: video ? "video" : "audio", chunked: false };
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const audio = ext === "weba";
    return { container: "WebM", mime: audio ? "audio/webm" : "video/webm", kind: audio ? "audio" : "video", chunked: false };
  }
  if (b.length >= 12 && ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(ascii(b, 4, 4))) {
    const brand = ascii(b, 8, 4);
    const audioOnly = brand.startsWith("M4A") || brand.startsWith("M4B") || ["m4a", "m4b", "aac"].includes(ext ?? "");
    return audioOnly
      ? { container: "M4A", mime: "audio/mp4", kind: "audio", chunked: true }
      : { container: brand.startsWith("qt") ? "MOV" : "MP4", mime: "video/mp4", kind: "video", chunked: true };
  }
  if (b.length >= 3 && ascii(b, 0, 3) === "ID3") return { container: "MP3", mime: "audio/mpeg", kind: "audio", chunked: false };
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
    // MPEG audio frame sync. Layer bits 00 means AAC (ADTS).
    const layer = (b[1] >> 1) & 3;
    return layer === 0
      ? { container: "AAC", mime: "audio/aac", kind: "audio", chunked: false }
      : { container: "MP3", mime: "audio/mpeg", kind: "audio", chunked: false };
  }
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { container: "AAC", mime: "audio/aac", kind: "audio", chunked: false };
  return null;
}

/** A guess at what an unknown file is, for the error message. */
export function describeUnknown(b: Uint8Array): string {
  if (b.length >= 4 && ascii(b, 1, 3) === "PDF") return "a PDF";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b) return "a ZIP archive";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "a PNG image";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "a JPEG image";
  if (b.length >= 6 && ascii(b, 0, 3) === "GIF") return "a GIF image";
  if (b.length >= 4 && b[0] === 0x1f && b[1] === 0x8b) return "a gzip archive";
  return "not an audio or video file";
}
