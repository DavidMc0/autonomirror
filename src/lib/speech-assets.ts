/**
 * Speech engine and model files from Autonomi: verified, cached, with the GitHub copies as backup.
 */
import type { ProgressEvent } from "@withautonomi/ant-browser-sdk";
import { SPEECH_BACKUP_BASE, type SpeechAssetSource } from "./speech-config";
import { readProgress } from "./progress";

export type AutonomiSpeechSource = Extract<SpeechAssetSource, { kind: "autonomi" }>;

export type SpeechLoadOrigin = "site" | "autonomi" | "cache" | "backup";

export interface SpeechAssetProgress {
  loaded: number;
  total: number | null;
  origin?: SpeechLoadOrigin;
}

/** Separate from Antnet's own caches (those start with "site-v1-"). */
export const SPEECH_CACHE = "autonomirror-speech-assets-v1";

/** Give up on Autonomi when no progress arrives for this long. */
export const SPEECH_IDLE_TIMEOUT_MS = 45_000;
/** Upper limit for one file, even if it keeps making slow progress. */
export const SPEECH_MAX_TIMEOUT_MS = 300_000;
/** After a timeout, don't make the user wait for Autonomi again for a short while. */
const TIMEOUT_COOLDOWN_MS = 60_000;
let timedOutAt = 0;
const coolingDown = () => timedOutAt > 0 && Date.now() - timedOutAt < TIMEOUT_COOLDOWN_MS;

export interface SpeechAssetDeps {
  download?: (address: string, options: { signal: AbortSignal; onProgress: (loaded: number) => void }) => Promise<Uint8Array>;
  fetch?: typeof fetch;
  /** null disables caching. */
  cache?: CacheStorage | null;
  idleTimeoutMs?: number;
  maxTimeoutMs?: number;
}

/** Hosts known to serve the vendored speech files next to the page. */
function hostsSpeechFiles(page: URL): boolean {
  const h = page.hostname;
  if (h === "get.autonomirror.com" || h.endsWith(".github.io")) return true;
  // Local dev and preview servers serve the full build too.
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

export function backupUrl(source: AutonomiSpeechSource): string {
  return new URL(source.fallbackPath, SPEECH_BACKUP_BASE).href;
}

export function resolveSpeechAssetUrl(source: SpeechAssetSource, pageUrl: string): string {
  if (source.kind === "site") return new URL(source.path, pageUrl).href;
  const page = new URL(pageUrl);
  // Antnet and other hosts don't bundle the speech files.
  return hostsSpeechFiles(page) ? new URL(source.fallbackPath, page).href : backupUrl(source);
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("This browser can't verify files (it needs a secure HTTPS page).");
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verify(buffer: ArrayBuffer, source: AutonomiSpeechSource): Promise<void> {
  if (buffer.byteLength !== source.size || (await sha256Hex(buffer)) !== source.sha256) {
    throw new Error("The downloaded speech file failed its SHA-256 check.");
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const b = bytes.buffer;
  if (b instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === b.byteLength) return b;
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out.buffer;
}

async function downloadFromAutonomi(
  source: AutonomiSpeechSource,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<Uint8Array> {
  const { getClient } = await import("./client");
  const client = await getClient();
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  const result = await client.download(source.address, {
    signal,
    onProgress: (e: ProgressEvent) => {
      const p = readProgress(e);
      if (p.unit === "bytes" && p.completed !== undefined) onProgress(p.completed);
      else if (p.fraction !== undefined) onProgress(Math.round(p.fraction * source.size));
    },
  });
  return result.bytes;
}

function cacheStorage(deps: SpeechAssetDeps): CacheStorage | null {
  if (deps.cache !== undefined) return deps.cache;
  try {
    return typeof caches !== "undefined" ? caches : null;
  } catch {
    return null;
  }
}

/** Cache operations must never hold up loading. */
async function quietly<T>(fn: () => Promise<T>, fallback: T, ms = 5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

class TimeoutError extends Error {}

async function withTimeout<T>(
  run: (signal: AbortSignal, touch: () => void) => Promise<T>,
  idleMs: number,
  maxMs: number,
): Promise<T> {
  const controller = new AbortController();
  let idle: ReturnType<typeof setTimeout> | undefined;
  let max: ReturnType<typeof setTimeout> | undefined;
  let reset: () => void = () => {};
  const timeout = new Promise<never>((_, reject) => {
    const expire = () => {
      reject(new TimeoutError("Downloading from Autonomi timed out."));
      controller.abort();
    };
    reset = () => {
      if (controller.signal.aborted) return;
      clearTimeout(idle);
      idle = setTimeout(expire, idleMs);
    };
    reset();
    max = setTimeout(expire, maxMs);
  });
  try {
    return await Promise.race([run(controller.signal, () => reset()), timeout]);
  } finally {
    clearTimeout(idle);
    clearTimeout(max);
    controller.abort();
  }
}

export async function loadAutonomiSpeechAsset(
  source: AutonomiSpeechSource,
  pageUrl: string,
  onProgress: (p: SpeechAssetProgress) => void,
  fetchSite: (url: string, onProgress: (p: SpeechAssetProgress) => void, fetchImpl?: typeof fetch) => Promise<ArrayBuffer>,
  deps: SpeechAssetDeps = {},
): Promise<ArrayBuffer> {
  const storage = cacheStorage(deps);
  const key = new URL("/.autonomirror-speech/" + source.address + "-" + source.sha256, pageUrl).href;

  if (storage) {
    const cached = await quietly<ArrayBuffer | null>(async () => {
      const cache = await storage.open(SPEECH_CACHE);
      const hit = await cache.match(key);
      if (!hit) return null;
      const buf = await hit.arrayBuffer();
      try {
        await verify(buf, source);
        return buf;
      } catch {
        await cache.delete(key);
        return null;
      }
    }, null);
    if (cached) {
      onProgress({ loaded: cached.byteLength, total: source.size, origin: "cache" });
      return cached;
    }
  }

  const store = async (buf: ArrayBuffer): Promise<void> => {
    if (!storage) return;
    await quietly(async () => {
      const cache = await storage.open(SPEECH_CACHE);
      await cache.put(key, new Response(buf, { headers: { "Content-Type": "application/octet-stream" } }));
    }, undefined);
  };

  try {
    if (coolingDown()) throw new TimeoutError("Autonomi timed out recently.");
    onProgress({ loaded: 0, total: source.size, origin: "autonomi" });
    const buf = await withTimeout(
      async (signal, touch) => {
        let last = 0;
        const report = (loaded: number) => {
          if (signal.aborted) return;
          const n = Math.max(0, Math.min(source.size, loaded));
          if (n > last) {
            last = n;
            touch();
          }
          onProgress({ loaded: last, total: source.size, origin: "autonomi" });
        };
        const bytes = deps.download
          ? await deps.download(source.address, { signal, onProgress: report })
          : await downloadFromAutonomi(source, signal, report);
        if (signal.aborted) throw new TimeoutError("Downloading from Autonomi timed out.");
        const out = toArrayBuffer(bytes);
        await verify(out, source);
        return out;
      },
      deps.idleTimeoutMs ?? SPEECH_IDLE_TIMEOUT_MS,
      deps.maxTimeoutMs ?? SPEECH_MAX_TIMEOUT_MS,
    );
    await store(buf);
    onProgress({ loaded: buf.byteLength, total: source.size, origin: "autonomi" });
    return buf;
  } catch (err) {
    if (err instanceof TimeoutError && !coolingDown()) timedOutAt = Date.now();
    console.warn("Speech file " + source.fallbackPath + ": Autonomi download failed, using the backup copy.", err);
  }

  onProgress({ loaded: 0, total: source.size, origin: "backup" });
  const first = resolveSpeechAssetUrl(source, pageUrl);
  const absolute = backupUrl(source);
  const urls = first === absolute ? [first] : [first, absolute];
  let lastError: unknown;
  for (const url of urls) {
    try {
      const buf = await fetchSite(url, (p) => onProgress({ loaded: p.loaded, total: source.size, origin: "backup" }), deps.fetch);
      const b = new Uint8Array(buf);
      if (source.unpackedSha256 && !(b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b)) {
        if ((await sha256Hex(buf)) !== source.unpackedSha256) throw new Error("The downloaded speech file failed its SHA-256 check.");
      } else {
        await verify(buf, source);
      }
      onProgress({ loaded: buf.byteLength, total: source.size, origin: "backup" });
      return buf;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Test hook. */
export function resetSpeechTimeouts(): void {
  timedOutAt = 0;
}

// A tiny module containing f32x4.relaxed_madd: valid only where relaxed SIMD is supported.
const RELAXED_VECTOR = [0xfd, 0x0c, ...new Array<number>(16).fill(0)];
const RELAXED_PROBE = new Uint8Array([
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
  1, 5, 1, 0x60, 0, 1, 0x7b,
  3, 2, 1, 0,
  10, 61, 1, 59, 0,
  ...RELAXED_VECTOR, ...RELAXED_VECTOR, ...RELAXED_VECTOR,
  0xfd, 0x85, 0x02, 0x0b,
]);

export function supportsRelaxedSimd(): boolean {
  try {
    return typeof WebAssembly !== "undefined" && WebAssembly.validate(RELAXED_PROBE);
  } catch {
    return false;
  }
}
