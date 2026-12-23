// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addLength, lacksLength } from "../src/lib/mp3";

/** An MPEG-1 Layer III, 44.1 kHz stereo frame. Index 9 is 128 kbps (417 bytes), 5 is 64 kbps (208 bytes). */
function frame(index: 9 | 5, tag?: { text: string; at: number; flags?: number }): Uint8Array<ArrayBuffer> {
  const f = new Uint8Array(index === 9 ? 417 : 208);
  f.set([0xff, 0xfb, index << 4, 0]);
  if (tag) {
    f.set(new TextEncoder().encode(tag.text), tag.at);
    f[tag.at + 7] = tag.flags ?? 0;
  }
  return f;
}
const many = (n: number, index: 9 | 5) => Array.from({ length: n }, () => frame(index));
const file = (...parts: Uint8Array<ArrayBuffer>[]) => new File(parts, "a.mp3", { type: "audio/mpeg" });
const bytesOf = async (f: Blob) => new Uint8Array(await f.arrayBuffer());

describe("lacksLength", () => {
  it("flags a varying bitrate with no stored length", async () => {
    expect(await lacksLength(file(...many(5, 9), ...many(5, 5)))).toBe(true);
  });
  it("finds a change after the first block", async () => {
    expect(await lacksLength(file(...many(6000, 9), ...many(5, 5)))).toBe(true);
  });
  it("skips an ID3 tag larger than a block", async () => {
    const size = 2_000_000;
    const id3 = new Uint8Array(size + 10);
    id3.set([0x49, 0x44, 0x33, 4, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
    expect(await lacksLength(file(id3, ...many(5, 9), ...many(5, 5)))).toBe(true);
  });
  it("accepts a stored length", async () => {
    const rest = [...many(3, 9), ...many(3, 5)];
    expect(await lacksLength(file(frame(9, { text: "Xing", at: 36, flags: 15 }), ...rest))).toBe(false);
    expect(await lacksLength(file(frame(9, { text: "VBRI", at: 36 }), ...rest))).toBe(false);
  });
  it("flags a Xing header without a frame count", async () => {
    expect(await lacksLength(file(frame(9, { text: "Xing", at: 36 }), ...many(3, 9)))).toBe(true);
  });
  it("accepts a constant bitrate, with or without a tag after it", async () => {
    expect(await lacksLength(file(...many(10, 9)))).toBe(false);
    expect(await lacksLength(file(...many(10, 9), new TextEncoder().encode("TAG" + " ".repeat(125))))).toBe(false);
  });
  it("ignores files that aren't MP3s, and empty ones", async () => {
    expect(await lacksLength(file(new TextEncoder().encode("hello".repeat(100))))).toBe(false);
    expect(await lacksLength(file())).toBe(false);
  });
});

describe("addLength", () => {
  const id3 = new Uint8Array(30);
  id3.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20]);
  const tag = new TextEncoder().encode("TAG" + " ".repeat(125));

  it("adds a header after the ID3 tag and leaves everything else alone", async () => {
    const original = file(id3, ...many(100, 9), ...many(300, 5), tag);
    const fixed = (await addLength(original))!;
    expect(fixed.name).toBe("a.mp3");
    expect(fixed.type).toBe("audio/mpeg");
    expect(await lacksLength(fixed)).toBe(false);

    const added = fixed.size - original.size;
    const [before, after] = [await bytesOf(original), await bytesOf(fixed)];
    expect(after.slice(0, 30)).toEqual(before.slice(0, 30));
    expect(after.slice(30 + added)).toEqual(before.slice(30));

    const view = new DataView(after.buffer, 30 + 36);
    expect(view.getUint32(4)).toBe(7);
    expect(view.getUint32(8)).toBe(400);
    expect(view.getUint32(12)).toBe(added + 100 * 417 + 300 * 208);
    // Halfway through the time is frame 200: 100 long frames and 100 short ones.
    const half = (added + 100 * 417 + 100 * 208) / (added + 100 * 417 + 300 * 208);
    expect(view.getUint8(16 + 50)).toBe(Math.floor(half * 256));
  });
  it("replaces a header that has no length", async () => {
    const fixed = (await addLength(file(frame(9, { text: "Xing", at: 36 }), ...many(10, 9), ...many(10, 5))))!;
    expect(new DataView((await bytesOf(fixed)).buffer).getUint32(36 + 8)).toBe(20);
    expect(new TextDecoder("latin1").decode(await fixed.arrayBuffer()).split("Xing")).toHaveLength(2);
  });
  it("carries on past a damaged part", async () => {
    const fixed = (await addLength(file(...many(50, 9), new Uint8Array(500), ...many(50, 5))))!;
    expect(new DataView((await bytesOf(fixed)).buffer).getUint32(36 + 8)).toBe(100);
  });
  it("gives up when it can't follow the audio", async () => {
    expect(await addLength(file(...many(10, 9), ...many(10, 5), new Uint8Array(300_000)))).toBeUndefined();
    expect(await addLength(file(new Uint8Array(1000)))).toBeUndefined();
  });
});
