import { describe, expect, it } from "vitest";
import { lacksLength } from "../src/lib/mp3";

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
const file = (...parts: Uint8Array<ArrayBuffer>[]) => {
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  // jsdom's Blob has no arrayBuffer().
  return { slice: (a: number, b: number) => ({ arrayBuffer: async () => bytes.slice(a, b).buffer }) } as unknown as Blob;
};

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
