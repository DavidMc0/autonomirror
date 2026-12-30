import { describe, expect, it } from "vitest";
import { clock, etaText, groupCues, subtitleName, timedWords, toSrt, toTxt, toVtt, wrapCaption, type TimedWord } from "../src/lib/subtitles";
import { parseMp4Audio } from "../src/lib/mp4";
import { sniffMedia } from "../src/lib/media-sniff";
import { Resampler } from "../src/lib/audio-decode";
import { readFileSync, existsSync } from "node:fs";

const w = (text: string, start: number, end: number, join = false): TimedWord => ({ text, start, end, join });

describe("cue grouping", () => {
  it("splits at sentence ends", () => {
    const cues = groupCues([w("Hello", 0, 0.4), w("there.", 0.5, 1.0), w("Next", 1.2, 1.6), w("one", 1.7, 2.0)]);
    expect(cues.map((c) => c.text)).toEqual(["Hello there.", "Next one"]);
  });

  it("splits at pauses of 0.8 s or more", () => {
    const cues = groupCues([w("one", 0, 0.5), w("two", 0.6, 1.0), w("three", 2.0, 2.5)]);
    expect(cues.map((c) => c.text)).toEqual(["one two", "three"]);
  });

  it("keeps cues within 6 seconds and 84 characters", () => {
    const words: TimedWord[] = [];
    for (let i = 0; i < 60; i++) words.push(w("word" + i, i * 0.3, i * 0.3 + 0.25));
    const cues = groupCues(words);
    for (const c of cues) {
      expect(c.text.length).toBeLessThanOrEqual(84);
      expect(c.words[c.words.length - 1].end - c.start).toBeLessThanOrEqual(6.01);
    }
    expect(cues.flatMap((c) => c.words).length).toBe(60);
  });

  it("prefers to split at a comma when a cue gets too long", () => {
    const words = [w("alpha", 0, 0.5), w("beta,", 0.6, 1.0), w("gamma", 1.1, 1.5), w("delta", 1.6, 2.0), w("epsilon", 2.1, 2.5)];
    const cues = groupCues(words, { maxChars: 24 });
    expect(cues[0].text).toBe("alpha beta,");
  });

  it("stretches short cues to 1 s without overlapping the next", () => {
    const cues = groupCues([w("Hi.", 0, 0.3), w("Yes.", 0.6, 0.9), w("Later.", 5, 5.2)]);
    expect(cues[0].end).toBeCloseTo(0.6);
    expect(cues[1].end).toBeCloseTo(1.6);
    expect(cues[2].end).toBeCloseTo(6.0);
  });

  it("drops paragraph markers and untimed words", () => {
    expect(timedWords([{ text: "a", start: 0, end: 1 }, { text: "\n\n" }, { text: "b" }])).toEqual([{ text: "a", start: 0, end: 1, join: undefined }]);
  });

  it("keeps punctuation joined to the word before", () => {
    const cues = groupCues([w("Hello", 0, 0.5), w(",", 0.5, 0.5, true), w("world", 0.6, 1)]);
    expect(cues[0].text).toBe("Hello, world");
  });
});

describe("subtitle formatting", () => {
  const cues = groupCues([w("And", 1.0, 1.2), w("so", 1.2, 1.4), w("my", 1.4, 1.6), w("fellow", 1.6, 2.0), w("Americans.", 2.0, 2.8)]);

  it("writes SRT with comma milliseconds and numbered cues", () => {
    expect(toSrt(cues)).toBe("1\n00:00:01,000 --> 00:00:02,800\nAnd so my fellow Americans.\n");
  });

  it("writes WebVTT with a header and dot milliseconds", () => {
    const vtt = toVtt(cues);
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:01.000 --> 00:00:02.800");
  });

  it("formats times past an hour", () => {
    const long = [{ start: 3723.456, end: 3725, text: "x", words: [] }];
    expect(toSrt(long)).toContain("01:02:03,456 --> 01:02:05,000");
  });

  it("wraps long captions onto two balanced lines", () => {
    const text = "a fully decentralized peer-to-peer network built for developers and AI-enabled builders";
    const lines = wrapCaption(text).split("\n");
    expect(lines.length).toBe(2);
    expect(lines.join(" ")).toBe(text);
  });

  it("writes plain text and names files after the source", () => {
    expect(toTxt(cues)).toBe("And so my fellow Americans.\n");
    expect(subtitleName("BuildJamDec10.m4a", "srt")).toBe("BuildJamDec10.srt");
    expect(subtitleName("x0x_intro.mp4", "vtt")).toBe("x0x_intro.vtt");
    expect(subtitleName(undefined, "txt")).toBe("transcript.txt");
  });

  it("formats clocks and ETAs", () => {
    expect(clock(75)).toBe("1:15");
    expect(clock(3723)).toBe("1:02:03");
    expect(etaText(20)).toBe("about 20 s left");
    expect(etaText(250)).toBe("about 4 min left");
  });
});

describe("media sniffing", () => {
  const bytes = (...parts: (number[] | string)[]) =>
    new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));

  it("detects common containers", () => {
    expect(sniffMedia(bytes("RIFF", [0, 0, 0, 0], "WAVE"))?.container).toBe("WAV");
    expect(sniffMedia(bytes("fLaC", [0, 0, 0, 0]))?.container).toBe("FLAC");
    expect(sniffMedia(bytes("OggS", [0, 0, 0, 0]))?.container).toBe("Ogg");
    expect(sniffMedia(bytes([0x1a, 0x45, 0xdf, 0xa3], [0, 0, 0, 0]))?.container).toBe("WebM");
    expect(sniffMedia(bytes("ID3", [4, 0, 0, 0, 0]))?.container).toBe("MP3");
    expect(sniffMedia(bytes([0xff, 0xfb], [0x90, 0]))?.container).toBe("MP3");
    expect(sniffMedia(bytes([0, 0, 0, 0x20], "ftyp", "M4A "))?.kind).toBe("audio");
    expect(sniffMedia(bytes([0, 0, 0, 0x20], "ftyp", "isom"))?.kind).toBe("video");
  });

  it("rejects non-media files", () => {
    expect(sniffMedia(bytes("%PDF-1.7"))).toBeNull();
    expect(sniffMedia(bytes([0x89], "PNG"))).toBeNull();
  });
});

describe("resampler", () => {
  it("turns 48 kHz into a third as many 16 kHz samples across chunks", () => {
    const r = new Resampler(48000);
    let total = 0;
    for (let k = 0; k < 10; k++) total += r.process(new Float32Array(4800).fill(0.5)).length;
    expect(Math.abs(total - 16000)).toBeLessThanOrEqual(2);
  });
});

const jam = "/workspace/autonomi/drafts/speech2/BuildJamDec10.m4a";
describe.skipIf(!existsSync(jam))("mp4 sample table", () => {
  it("reads the Build Jam audio track", () => {
    const t = parseMp4Audio(new Uint8Array(readFileSync(jam)));
    expect(t.codec).toBe("mp4a.40.2");
    expect(t.sampleRate).toBe(48000);
    expect(t.channels).toBe(2);
    expect(t.hasVideo).toBe(false);
    expect(t.duration).toBeGreaterThan(5600);
    expect(t.samples.length).toBeGreaterThan(200000);
  });
});

describe("stray fragments", () => {
  it("joins a short leftover after a length split back onto the previous cue", () => {
    const words = "a fully decentralized peer-to-peer network built for developers and AI-enabled builders.".split(" ");
    const cues = groupCues(words.map((t, i) => w(t, i * 0.4, i * 0.4 + 0.35)));
    expect(cues.some((c) => c.text === "builders.")).toBe(false);
    expect(cues.map((c) => c.text).join(" ")).toBe(words.join(" "));
  });
});
