/**
 * Fetch a public file from Autonomi into memory for /speech/, using the same client as the
 * download page (src/lib/client.ts) and the SDK's verified download().
 */
import type { AutonomiClient, ProgressEvent } from "@withautonomi/ant-browser-sdk";
import { describeError, getClient, MAX_BUFFERED_DOWNLOAD_BYTES } from "./client";
import { readProgress } from "./progress";

export type FetchPhase = "connecting" | "finding" | "downloading";

export interface FetchProgress {
  phase: FetchPhase;
  loaded?: number;
  total?: number;
  /** 0–1 when known. */
  fraction?: number;
}

export class SpeechFetchError extends Error {
  constructor(
    message: string,
    readonly reason: "not-found" | "too-large" | "cancelled" | "network" | "failed",
  ) {
    super(message);
  }
}

export interface FetchedFile {
  bytes: Uint8Array;
  size: number;
}

/**
 * Look up the file's size, refuse it if this browser can't hold it, then download and verify it.
 * onSize runs once the size is known, before the content is fetched.
 */
export async function fetchAutonomiFile(
  address: string,
  options: {
    signal: AbortSignal;
    onProgress: (p: FetchProgress) => void;
    onSize?: (size: number) => void;
    tooLarge?: (size: number) => string | null;
  },
): Promise<FetchedFile> {
  const { signal, onProgress } = options;
  onProgress({ phase: "connecting" });
  let client: AutonomiClient;
  try {
    client = await getClient();
  } catch (err) {
    throw new SpeechFetchError("Couldn't connect to the Autonomi network from this browser. Check your connection and try again.", "network");
  }
  if (signal.aborted) throw new SpeechFetchError("Cancelled.", "cancelled");

  onProgress({ phase: "finding" });
  let size: number;
  try {
    const reader = await client.openFile(address, { signal });
    size = reader.size;
    reader.close();
  } catch (err) {
    throw mapError(err, signal);
  }
  options.onSize?.(size);
  const custom = options.tooLarge?.(size);
  if (custom) throw new SpeechFetchError(custom, "too-large");
  if (size > MAX_BUFFERED_DOWNLOAD_BYTES) {
    throw new SpeechFetchError(
      `This file is ${(size / 1e9).toFixed(2)} GB. Browser transcription can only hold files up to 1 GB in memory.`,
      "too-large",
    );
  }

  try {
    const result = await client.download(address, {
      signal,
      onProgress: (e: ProgressEvent) => {
        const p = readProgress(e);
        if (p.unit === "bytes" && p.total) onProgress({ phase: "downloading", loaded: p.completed, total: p.total, fraction: p.fraction });
        else if (p.fraction !== undefined) onProgress({ phase: "downloading", fraction: p.fraction, total: size, loaded: Math.round(p.fraction * size) });
        else onProgress({ phase: "downloading", total: size });
      },
    });
    return { bytes: result.bytes, size: result.bytes.byteLength };
  } catch (err) {
    throw mapError(err, signal);
  }
}

function mapError(err: unknown, signal: AbortSignal): SpeechFetchError {
  const info = describeError(err);
  if (signal.aborted || info.cancelled) return new SpeechFetchError("Cancelled.", "cancelled");
  if (info.connection) return new SpeechFetchError("Couldn't connect to the Autonomi network from this browser. Check your connection and try again.", "network");
  if (info.code === "LOOKUP_FAILED" || info.code === "OPEN_FILE_FAILED" || info.code === "DOWNLOAD_FAILED" || info.code === "INVALID_SOURCE") {
    return new SpeechFetchError("No file was found at that address. Check the 64-character address and try again.", "not-found");
  }
  return new SpeechFetchError("The download from Autonomi failed: " + info.message, "failed");
}
