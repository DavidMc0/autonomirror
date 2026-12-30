/**
 * Where the /speech/ demo loads TinyASR from.
 *
 * Today every file is vendored in this repository and served by GitHub Pages next to the page
 * (public/speech/tinyasr/, public/speech/models/), so the paths are relative to /speech/.
 *
 * Later Autonomi swap (model + wasm loaded from Autonomi, ideally through Antnet):
 *   1. Upload public/speech/tinyasr/*.wasm and public/speech/models/*.gz to Autonomi and put their addresses here,
 *      e.g. { kind: "autonomi", address: "<64 hex>" }.
 *   2. In loadSpeechAsset() below, fetch Autonomi sources with @withautonomi/ant-browser-sdk 0.2.0
 *      (AutonomiClient, as src/lib/client.ts does for /d/) and return the bytes. Everything after
 *      that (gzip check, DecompressionStream, the worker protocol) stays the same, because the
 *      demo only ever needs the bytes.
 *   3. Keep the GitHub copies as a fallback if the Autonomi read fails.
 * Nothing else on the page knows where the bytes came from.
 */

export type SpeechAssetSource =
  | { kind: "site"; path: string }
  | { kind: "autonomi"; address: string };

export interface SpeechAssets {
  /** Single-threaded WebAssembly build (SIMD128). */
  wasm: SpeechAssetSource;
  /** Same build with relaxed SIMD: faster where the browser supports it, identical results. */
  wasmRelaxed: SpeechAssetSource;
  /** English / Russian / Ukrainian INT4 model, gzip-compressed. */
  model: SpeechAssetSource;
  /** Silero VAD (MIT), gzip-compressed. */
  vad: SpeechAssetSource;
  /** Optional paragraph / line-break model, gzip-compressed. */
  para: SpeechAssetSource;
}

export const SPEECH_ASSETS: SpeechAssets = {
  wasm: { kind: "site", path: "tinyasr/tinyasr.wasm" },
  wasmRelaxed: { kind: "site", path: "tinyasr/tinyasr-relaxed.wasm" },
  model: { kind: "site", path: "models/en-ru-uk.tzf.gz" },
  vad: { kind: "site", path: "models/silero_vad.onnx.gz" },
  para: { kind: "site", path: "models/tinypar.tpar.gz" },
};

/** The languages in the en-ru-uk pack. TinyASR recognises exactly one language per recording. */
export const SPEECH_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "ru", name: "Russian" },
  { code: "uk", name: "Ukrainian" },
] as const;

export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number]["code"];

export function isSpeechLanguage(value: string): value is SpeechLanguage {
  return SPEECH_LANGUAGES.some((l) => l.code === value);
}

/** Public Autonomi files offered as samples on the "From Autonomi" tab. Add an entry to offer another. */
export interface SpeechSample {
  label: string;
  address: string;
  name: string;
}

export const SPEECH_SAMPLES: readonly SpeechSample[] = [
  {
    label: "x0x intro video (6 min)",
    address: "3695a74d623705e492cee5c5968a2dbcaab73ba598c9e7c65a9b613eb0df7e62",
    name: "x0x_intro.mp4",
  },
];
