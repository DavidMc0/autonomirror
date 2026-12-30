import type { SpeechAssetSource } from "./speech-config";
import { loadAutonomiSpeechAsset, resolveSpeechAssetUrl, type SpeechAssetDeps, type SpeechLoadOrigin } from "./speech-assets";

/** The site URL of an asset, or the backup URL of an Autonomi asset, for this page. */
export function assetUrl(source: SpeechAssetSource, pageUrl: string): string {
  return resolveSpeechAssetUrl(source, pageUrl);
}

/** True when the bytes start with the gzip magic number (1f 8b). */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Unpack gzip data; return anything else unchanged. GitHub Pages serves .gz files as
 * "application/gzip" without Content-Encoding, so the browser hands over the compressed bytes
 * and we unpack them here. If a host ever did set Content-Encoding: gzip, fetch() would already
 * have unpacked it and the magic-number check leaves those bytes alone.
 */
export async function gunzipIfNeeded(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isGzip(new Uint8Array(buffer))) return buffer;
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser can't unpack gzip (DecompressionStream missing). Please update it.");
  }
  // Not Blob.stream(): some environments (and older Safari) lack it.
  const stream = new Response(buffer).body!.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export interface DownloadProgress {
  loaded: number;
  total: number | null;
  origin?: SpeechLoadOrigin;
}

/** Download a file, reporting progress as bytes arrive. */
export async function fetchWithProgress(
  url: string,
  onProgress: (p: DownloadProgress) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<ArrayBuffer> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length"));
  const total = Number.isFinite(length) && length > 0 ? length : null;
  if (!response.body) {
    const buf = await response.arrayBuffer();
    onProgress({ loaded: buf.byteLength, total: total ?? buf.byteLength });
    return buf;
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  onProgress({ loaded, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total });
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out.buffer;
}

/** Load one speech asset and return the raw bytes. Autonomi sources fall back to the GitHub copies. */
export async function loadSpeechAsset(
  source: SpeechAssetSource,
  pageUrl: string,
  onProgress: (p: DownloadProgress) => void = () => {},
  deps: SpeechAssetDeps = {},
): Promise<ArrayBuffer> {
  if (source.kind === "autonomi") return loadAutonomiSpeechAsset(source, pageUrl, onProgress, fetchWithProgress, deps);
  return fetchWithProgress(assetUrl(source, pageUrl), onProgress, deps.fetch);
}

/** One timed word (or "\n" / "\n\n") as TinyASR reports it. */
export interface SpeechWord {
  text: string;
  start?: number;
  end?: number;
  /** Joined to the previous word without a space. */
  join?: boolean;
}

export interface SpeechEvent {
  type: "commit" | "replace" | "partial" | string;
  words?: SpeechWord[];
  open?: SpeechWord[];
  tail?: SpeechWord[];
}

/** Join TinyASR words into plain text, the same way its own demo does. */
export function wordsToText(words: readonly SpeechWord[]): string {
  let out = "";
  words.forEach((w, i) => {
    if (w.text === "\n" || w.text === "\n\n") {
      out += w.text;
      return;
    }
    if (i > 0 && !w.join && !out.endsWith("\n")) out += " ";
    out += w.text;
  });
  return out;
}

/**
 * The transcript built from TinyASR events. "commit" appends final words, "replace" rewrites the
 * current paragraph after a full-context re-decode, and "partial" carries words that may still
 * change (shown greyed out while listening).
 */
export class Transcript {
  private paragraphs: SpeechWord[][] = [[]];
  private open: SpeechWord[] = [];
  private tail: SpeechWord[] = [];

  /** Start a new paragraph (a new recording). */
  newParagraph(): void {
    if (this.paragraphs[this.paragraphs.length - 1].length) this.paragraphs.push([]);
    this.open = [];
    this.tail = [];
  }

  clear(): void {
    this.paragraphs = [[]];
    this.open = [];
    this.tail = [];
  }

  apply(events: readonly SpeechEvent[]): void {
    for (const e of events) {
      const current = this.paragraphs[this.paragraphs.length - 1];
      if (e.type === "commit") {
        current.push(...(e.words ?? []));
        this.open = [];
        this.tail = [];
      } else if (e.type === "replace") {
        current.splice(0, current.length, ...(e.words ?? []));
        this.open = [];
        this.tail = [];
      } else if (e.type === "partial") {
        this.open = e.open ?? [];
        this.tail = e.tail ?? [];
      }
    }
  }

  /** Final text only. */
  finalText(): string {
    return this.paragraphs
      .filter((p) => p.length)
      .map((p) => wordsToText(p))
      .join("\n\n")
      .trim();
  }

  /** Final text plus the not-yet-final words, for the live display. */
  liveParts(): { final: string; pending: string } {
    const final = this.finalText();
    const pendingWords = [...this.open, ...this.tail];
    let pending = wordsToText(pendingWords);
    if (pending && final && !final.endsWith("\n") && !pendingWords[0]?.join) pending = " " + pending;
    return { final, pending };
  }

  get isEmpty(): boolean {
    return !this.finalText() && !this.open.length && !this.tail.length;
  }
}

/** "12.3 MB" with one decimal, for download progress. */
export function formatMb(bytes: number): string {
  return (bytes / 1e6).toFixed(1) + " MB";
}

/** Download progress as a percentage 0–100, or null when the total is unknown. */
export function progressPercent(loaded: number, total: number | null): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
}

/** "3.2× faster than real time" style speed summary. */
export function speedSummary(audioSeconds: number, elapsedSeconds: number): string {
  if (!(audioSeconds > 0) || !(elapsedSeconds > 0)) return "";
  const x = audioSeconds / elapsedSeconds;
  return `${audioSeconds.toFixed(1)} s of audio in ${elapsedSeconds.toFixed(1)} s (${x.toFixed(1)}× real time)`;
}
