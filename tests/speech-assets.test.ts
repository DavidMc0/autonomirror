import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SPEECH_ASSETS } from "../src/lib/speech-config";
import { loadSpeechAsset } from "../src/lib/speech";
import {
  SPEECH_CACHE,
  resetSpeechTimeouts,
  supportsRelaxedSimd,
  type AutonomiSpeechSource,
  type SpeechAssetProgress,
} from "../src/lib/speech-assets";

const bytes = new TextEncoder().encode("verified speech asset");
const source: AutonomiSpeechSource = {
  kind: "autonomi",
  address: "ab".repeat(32),
  sha256: createHash("sha256").update(bytes).digest("hex"),
  size: bytes.byteLength,
  fallbackPath: "models/test.gz",
};
const MAIN = "https://get.autonomirror.com/speech/?addr=123";
const ANTNET = "https://p" + "cd".repeat(32) + ".antnet.autonomirror.com/speech/";

function memoryCache() {
  const stores = new Map<string, Map<string, ArrayBuffer>>();
  const storage = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        async match(key: string) {
          const v = m.get(key);
          return v ? new Response(v.slice(0)) : undefined;
        },
        async put(key: string, response: Response) {
          m.set(key, await response.arrayBuffer());
        },
        async delete(key: string) {
          return m.delete(key);
        },
      };
    },
  };
  return { stores, storage: storage as unknown as CacheStorage };
}

const backupFetch = (content: Uint8Array = bytes) =>
  vi.fn(async () => new Response(content.slice().buffer as ArrayBuffer, { status: 200 }));

beforeEach(() => {
  resetSpeechTimeouts();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("speech assets on Autonomi", () => {
  it("records the correct size and SHA-256 of every vendored backup", () => {
    for (const s of Object.values(SPEECH_ASSETS)) {
      expect(s.kind).toBe("autonomi");
      if (s.kind !== "autonomi") continue;
      const file = readFileSync(resolve(import.meta.dirname, "../public/speech", s.fallbackPath));
      expect(s.address).toMatch(/^[0-9a-f]{64}$/);
      expect(file.byteLength).toBe(s.size);
      expect(createHash("sha256").update(file).digest("hex")).toBe(s.sha256);
    }
  });

  it("detects relaxed SIMD support", () => {
    expect(supportsRelaxedSimd()).toBe(WebAssembly.validate(
      new Uint8Array(readFileSync(resolve(import.meta.dirname, "../public/speech/tinyasr/tinyasr-relaxed.wasm"))),
    ));
  });

  it("loads and verifies from Autonomi, then uses the browser cache", async () => {
    const { storage } = memoryCache();
    const download = vi.fn(async (_a: string, o: { onProgress: (n: number) => void }) => {
      o.onProgress(5);
      return bytes.slice();
    });
    const fetch = backupFetch();
    const progress: SpeechAssetProgress[] = [];
    const out = await loadSpeechAsset(source, MAIN, (p) => progress.push(p), { download, fetch: fetch as unknown as typeof globalThis.fetch, cache: storage });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(progress.some((p) => p.loaded === 5 && p.origin === "autonomi")).toBe(true);
    expect(fetch).not.toHaveBeenCalled();

    const again: SpeechAssetProgress[] = [];
    const cached = await loadSpeechAsset(source, MAIN, (p) => again.push(p), { download, fetch: fetch as unknown as typeof globalThis.fetch, cache: storage });
    expect(Array.from(new Uint8Array(cached))).toEqual(Array.from(bytes));
    expect(download).toHaveBeenCalledTimes(1);
    expect(again.at(-1)?.origin).toBe("cache");
  });

  it("discards a corrupted cache entry", async () => {
    const { storage, stores } = memoryCache();
    const download = vi.fn(async () => bytes.slice());
    await loadSpeechAsset(source, MAIN, () => {}, { download, cache: storage });
    const m = stores.get(SPEECH_CACHE)!;
    for (const k of m.keys()) m.set(k, new Uint8Array([1, 2, 3]).buffer);
    const out = await loadSpeechAsset(source, MAIN, () => {}, { download, cache: storage });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("falls back to the relative copy on the main site", async () => {
    const fetch = backupFetch();
    const progress: SpeechAssetProgress[] = [];
    const out = await loadSpeechAsset(source, MAIN, (p) => progress.push(p), {
      download: async () => { throw new Error("offline"); },
      fetch: fetch as unknown as typeof globalThis.fetch,
      cache: null,
    });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(fetch).toHaveBeenCalledWith("https://get.autonomirror.com/speech/models/test.gz");
    expect(progress.at(-1)?.origin).toBe("backup");
  });

  it("uses the absolute GitHub backup inside Antnet when the bytes are wrong", async () => {
    const fetch = backupFetch();
    const out = await loadSpeechAsset(source, ANTNET, () => {}, {
      download: async () => new Uint8Array(bytes.length),
      fetch: fetch as unknown as typeof globalThis.fetch,
      cache: null,
    });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("https://get.autonomirror.com/speech/models/test.gz");
  });

  it("times out, aborts the download and uses the backup", async () => {
    const fetch = backupFetch();
    let signal: AbortSignal | undefined;
    const out = await loadSpeechAsset(source, ANTNET, () => {}, {
      download: (_a, o) => {
        signal = o.signal;
        return new Promise(() => {});
      },
      fetch: fetch as unknown as typeof globalThis.fetch,
      cache: null,
      idleTimeoutMs: 20,
    });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(signal?.aborted).toBe(true);
    const next = vi.fn(async () => bytes.slice());
    await loadSpeechAsset(source, ANTNET, () => {}, { download: next, fetch: fetch as unknown as typeof globalThis.fetch, cache: null });
    expect(next).not.toHaveBeenCalled();
  });

  it("enforces the overall time limit", async () => {
    const fetch = backupFetch();
    await loadSpeechAsset(source, ANTNET, () => {}, {
      download: () => new Promise(() => {}),
      fetch: fetch as unknown as typeof globalThis.fetch,
      cache: null,
      idleTimeoutMs: 1000,
      maxTimeoutMs: 20,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("tries the absolute backup if a relative backup is missing", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.startsWith("http://localhost")
        ? new Response("missing", { status: 404 })
        : new Response(bytes.slice().buffer as ArrayBuffer),
    );
    const out = await loadSpeechAsset(source, "http://localhost:4173/speech/", () => {}, {
      download: async () => { throw new Error("offline"); },
      fetch: fetch as unknown as typeof globalThis.fetch,
      cache: null,
    });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([
      "http://localhost:4173/speech/models/test.gz",
      "https://get.autonomirror.com/speech/models/test.gz",
    ]);
  });

  it("works when browser storage is unavailable", async () => {
    const storage = { open: async () => { throw new Error("denied"); } } as unknown as CacheStorage;
    const out = await loadSpeechAsset(source, MAIN, () => {}, { download: async () => bytes.slice(), cache: storage });
    expect(Array.from(new Uint8Array(out))).toEqual(Array.from(bytes));
  });

  it("refuses a corrupted backup copy", async () => {
    await expect(loadSpeechAsset(source, ANTNET, () => {}, {
      download: async () => { throw new Error("offline"); },
      fetch: backupFetch(new Uint8Array([9])) as unknown as typeof globalThis.fetch,
      cache: null,
    })).rejects.toThrow(/SHA-256/);
  });
});
