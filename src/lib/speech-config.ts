/**
 * Where the /speech/ demo loads TinyASR from.
 *
 * All five files are public on Autonomi. loadSpeechAsset() in src/lib/speech.ts reads them with
 * @withautonomi/ant-browser-sdk 0.2.0, checks SHA-256 and caches verified bytes in the browser.
 * If Autonomi fails, the vendored copies in public/speech/ (served by GitHub Pages) are the backup.
 */

/** Backup copies, used from Antnet and any other host that doesn't bundle the speech files. */
export const SPEECH_BACKUP_BASE = "https://get.autonomirror.com/speech/";

export type SpeechAssetSource =
  | { kind: "site"; path: string }
  | {
      kind: "autonomi";
      address: string;
      sha256: string;
      size: number;
      fallbackPath: string;
      /** Vite's local servers send .gz with Content-Encoding: gzip, so the browser unpacks the backup itself. */
      unpackedSha256?: string;
    };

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
  wasm: {
    kind: "autonomi",
    address: "32a28beeb32719d84314a24144af36693790f1ffd83d67d5f8eb6b5a81dc57e7",
    sha256: "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
    size: 885977,
    fallbackPath: "tinyasr/tinyasr.wasm",
  },
  wasmRelaxed: {
    kind: "autonomi",
    address: "2c154571e2feecfe16d4688f61511fc1470e2bec224ee7ad192ae622ed9f1eb9",
    sha256: "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
    size: 881201,
    fallbackPath: "tinyasr/tinyasr-relaxed.wasm",
  },
  model: {
    kind: "autonomi",
    address: "f2d51be525713c4417fca026913d56a9af59696f46537ecf4ec2f20c3b91e90d",
    sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    unpackedSha256: "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69",
    size: 33400935,
    fallbackPath: "models/en-ru-uk.tzf.gz",
  },
  vad: {
    kind: "autonomi",
    address: "64046ef85756d0d4f4d543b7aaa0a8b5b80f4035e27d2b40622d93dff9c2e8c3",
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    unpackedSha256: "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
    size: 1936861,
    fallbackPath: "models/silero_vad.onnx.gz",
  },
  para: {
    kind: "autonomi",
    address: "41b6592a8b546cfc61d033b623e1b7fd5749a849f0341215ac11d3e7a1c13d5d",
    sha256: "e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c",
    unpackedSha256: "0a1d94dd4580a67ba3a38946ff66681e2640bf02e411604410a12b6103896ac9",
    size: 714848,
    fallbackPath: "models/tinypar.tpar.gz",
  },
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
