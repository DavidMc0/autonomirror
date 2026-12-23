import { describe, expect, it } from "vitest";
import { audioTypeFor, formatTime, withStreamType } from "../src/lib/media";

describe("audioTypeFor", () => {
  it("recognises m4a in any case", () => {
    expect(audioTypeFor("talk.m4a")).toBe("audio/mp4");
    expect(audioTypeFor("Build Jam 1.2.M4A")).toBe("audio/mp4");
  });
  it.each([
    ["song.mp3", "audio/mpeg"],
    ["book.m4b", "audio/mp4"],
    ["a.aac", "audio/aac"],
    ["a.wav", "audio/wav"],
    ["a.flac", "audio/flac"],
    ["a.ogg", "audio/ogg"],
    ["a.oga", "audio/ogg"],
    ["a.opus", "audio/ogg"],
  ])("plays %s as %s", (name, type) => expect(audioTypeFor(name)).toBe(type));
  it("ignores everything else", () => {
    for (const name of ["talk.m4a.zip", "m4a", "talk", "clip.mp4", "old.wma", "studio.aiff", "x.constructor"]) {
      expect(audioTypeFor(name)).toBeUndefined();
    }
  });
});

describe("withStreamType", () => {
  it("replaces only the type", () => {
    const url = withStreamType("https://x.test/d/__autonomi_stream/ab/file?size=9&type=application%2Foctet-stream&name=a+b.m4a", "audio/mp4");
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ size: "9", type: "audio/mp4", name: "a b.m4a" });
  });
});

describe("formatTime", () => {
  it.each([
    [0, "0:00"],
    [7.9, "0:07"],
    [754, "12:34"],
    [3723, "1:02:03"],
    [NaN, "0:00"],
    [Infinity, "0:00"],
  ])("%s → %s", (seconds, text) => expect(formatTime(seconds)).toBe(text));
});
