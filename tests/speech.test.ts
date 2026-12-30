import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { SPEECH_ASSETS, SPEECH_LANGUAGES, isSpeechLanguage } from "../src/lib/speech-config";
import {
  Transcript,
  assetUrl,
  fetchWithProgress,
  formatMb,
  gunzipIfNeeded,
  isGzip,
  progressPercent,
  speedSummary,
  wordsToText,
} from "../src/lib/speech";

describe("speech asset config", () => {
  it("points every asset at a file vendored on the site, relative to /speech/", () => {
    for (const source of Object.values(SPEECH_ASSETS)) {
      expect(source.kind).toBe("site");
      if (source.kind === "site") expect(source.path).not.toMatch(/^(\/|https?:)/);
    }
  });

  it("resolves asset paths against the page URL, including under a sub-path base", () => {
    expect(assetUrl(SPEECH_ASSETS.model, "https://get.autonomirror.com/speech/")).toBe(
      "https://get.autonomirror.com/speech/models/en-ru-uk.tzf.gz",
    );
    expect(assetUrl(SPEECH_ASSETS.wasm, "https://example.github.io/autonomirror/speech/")).toBe(
      "https://example.github.io/autonomirror/speech/tinyasr/tinyasr.wasm",
    );
  });

  it("refuses Autonomi sources until the swap is built", () => {
    expect(() => assetUrl({ kind: "autonomi", address: "ab".repeat(32) }, "https://get.autonomirror.com/speech/")).toThrow(
      /not supported yet/,
    );
  });

  it("offers exactly English, Russian and Ukrainian", () => {
    expect(SPEECH_LANGUAGES.map((l) => l.code)).toEqual(["en", "ru", "uk"]);
    expect(isSpeechLanguage("ru")).toBe(true);
    expect(isSpeechLanguage("fr")).toBe(false);
  });
});

describe("gzip handling", () => {
  it("detects gzip by its magic number", () => {
    expect(isGzip(new Uint8Array([0x1f, 0x8b, 0x08]))).toBe(true);
    expect(isGzip(new Uint8Array([0x00, 0x8b]))).toBe(false);
    expect(isGzip(new Uint8Array([0x1f]))).toBe(false);
  });

  it("unpacks gzip bytes, as GitHub Pages serves .gz files compressed", async () => {
    const plain = new TextEncoder().encode("tinyasr model bytes ".repeat(50));
    const gz = gzipSync(plain);
    const out = new Uint8Array(await gunzipIfNeeded(gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength) as ArrayBuffer));
    expect(new TextDecoder().decode(out)).toBe(new TextDecoder().decode(plain));
  });

  it("leaves bytes alone when the host already unpacked them", async () => {
    const plain = new TextEncoder().encode("already unpacked");
    const out = new Uint8Array(await gunzipIfNeeded(plain.buffer as ArrayBuffer));
    expect(new TextDecoder().decode(out)).toBe("already unpacked");
  });
});

describe("download progress", () => {
  it("reports progress as bytes arrive and joins the chunks", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const fakeFetch = (async () =>
      new Response(body, { status: 200, headers: { "content-length": "5" } })) as unknown as typeof fetch;
    const seen: number[] = [];
    const buf = await fetchWithProgress("https://example.test/m.gz", (p) => seen.push(p.loaded), fakeFetch);
    expect([...new Uint8Array(buf)]).toEqual([1, 2, 3, 4, 5]);
    expect(seen).toEqual([0, 3, 5]);
  });

  it("throws on an HTTP error", async () => {
    const fakeFetch = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(fetchWithProgress("https://example.test/missing", () => {}, fakeFetch)).rejects.toThrow(/404/);
  });

  it("formats sizes and percentages", () => {
    expect(formatMb(33_400_935)).toBe("33.4 MB");
    expect(progressPercent(16_700_000, 33_400_935)).toBe(50);
    expect(progressPercent(10, null)).toBeNull();
    expect(progressPercent(100, 50)).toBe(100);
  });
});

describe("transcript", () => {
  it("joins words with spaces, respecting joins and line breaks", () => {
    expect(
      wordsToText([
        { text: "Hello" },
        { text: "," , join: true },
        { text: "world" },
        { text: "\n" },
        { text: "Next" },
        { text: "line" },
      ]),
    ).toBe("Hello, world\nNext line");
  });

  it("applies commit, replace and partial events", () => {
    const t = new Transcript();
    expect(t.isEmpty).toBe(true);
    t.apply([{ type: "partial", open: [{ text: "the" }], tail: [{ text: "quick" }] }]);
    expect(t.liveParts()).toEqual({ final: "", pending: "the quick" });
    t.apply([{ type: "commit", words: [{ text: "The" }, { text: "quick" }, { text: "brown" }] }]);
    expect(t.liveParts()).toEqual({ final: "The quick brown", pending: "" });
    t.apply([{ type: "replace", words: [{ text: "The" }, { text: "quick" }, { text: "brown" }, { text: "fox." }] }]);
    expect(t.finalText()).toBe("The quick brown fox.");
    t.apply([{ type: "partial", open: [{ text: "jumps" }], tail: [] }]);
    expect(t.liveParts()).toEqual({ final: "The quick brown fox.", pending: " jumps" });
  });

  it("keeps separate recordings in separate paragraphs", () => {
    const t = new Transcript();
    t.newParagraph();
    t.apply([{ type: "commit", words: [{ text: "First." }] }]);
    t.newParagraph();
    t.apply([{ type: "commit", words: [{ text: "Second." }] }]);
    expect(t.finalText()).toBe("First.\n\nSecond.");
    t.clear();
    expect(t.isEmpty).toBe(true);
  });

  it("summarises transcription speed", () => {
    expect(speedSummary(10, 2)).toBe("10.0 s of audio in 2.0 s (5.0× real time)");
    expect(speedSummary(0, 2)).toBe("");
  });
});
