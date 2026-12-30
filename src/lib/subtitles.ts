/** Subtitles and timed transcript segments for /speech/, built from TinyASR word timestamps. */

import { wordsToText, type SpeechWord } from "./speech";

export interface TimedWord {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export interface Cue {
  start: number;
  end: number;
  text: string;
  words: TimedWord[];
}

export interface CueOptions {
  /** Longest caption, in characters (two lines of about 42). */
  maxChars?: number;
  /** Longest caption, in seconds. */
  maxSeconds?: number;
  /** Shortest caption, in seconds. */
  minSeconds?: number;
  /** A silence this long between words ends a caption. */
  pauseSeconds?: number;
}

const DEFAULTS: Required<CueOptions> = { maxChars: 84, maxSeconds: 6, minSeconds: 1, pauseSeconds: 0.8 };

/** Keep only real words with timings; drop paragraph markers and untimed entries. */
export function timedWords(words: readonly SpeechWord[]): TimedWord[] {
  const out: TimedWord[] = [];
  for (const w of words) {
    if (!w.text || w.text === "\n" || w.text === "\n\n") continue;
    if (typeof w.start !== "number" || typeof w.end !== "number") continue;
    out.push({ text: w.text, start: w.start, end: Math.max(w.start, w.end), join: w.join });
  }
  return out;
}

const endsSentence = (text: string) => /[.?!…]["')\]]?$/.test(text);
const endsClause = (text: string) => /[,;:]["')\]]?$/.test(text);

function cueText(words: readonly TimedWord[]): string {
  return wordsToText(words).replace(/\s+/g, " ").trim();
}

/**
 * Group timed words into caption cues:
 * - a sentence end, or a pause of 0.8 s or more, ends a cue;
 * - a cue never runs past 84 characters or 6 seconds; when it would, it splits at the last
 *   comma or clause end if there is one, otherwise before the word that would overflow;
 * - cues shorter than 1 second are stretched to 1 second where the next cue allows, and a
 *   cue ends before the next one starts.
 */
export function groupCues(input: readonly TimedWord[], options: CueOptions = {}): Cue[] {
  const o = { ...DEFAULTS, ...options };
  const words = [...input].sort((a, b) => a.start - b.start);
  const cues: Cue[] = [];
  let current: TimedWord[] = [];

  const flush = (upto = current.length) => {
    if (upto <= 0) return;
    const part = current.slice(0, upto);
    cues.push({ start: part[0].start, end: part[part.length - 1].end, text: cueText(part), words: part });
    current = current.slice(upto);
  };

  for (const w of words) {
    if (current.length) {
      const prev = current[current.length - 1];
      const gap = w.start - prev.end;
      const length = cueText([...current, w]).length;
      const span = w.end - current[0].start;
      if (endsSentence(prev.text) || gap >= o.pauseSeconds) {
        flush();
      } else if (length > o.maxChars || span > o.maxSeconds) {
        // Prefer splitting after the last clause end in the cue.
        let split = -1;
        for (let i = current.length - 1; i >= 0; i--) {
          if (endsClause(current[i].text) && i < current.length - 1) {
            split = i + 1;
            break;
          }
        }
        flush(split > 0 ? split : current.length);
      }
    }
    current.push(w);
  }
  flush();

  // A length or duration split can leave a stray word or two ("builders.") as its own cue.
  // Join such fragments back onto the cue before when that cue doesn't end a sentence and the
  // two together still fit.
  for (let i = 1; i < cues.length; i++) {
    const prev = cues[i - 1];
    const cue = cues[i];
    const fragment = cue.words.length <= 2 && cue.text.length <= 16;
    if (!fragment || endsSentence(prev.text) || cue.start - prev.end >= o.pauseSeconds) continue;
    const joined = cueText([...prev.words, ...cue.words]);
    if (joined.length > o.maxChars + 12 || cue.end - prev.start > o.maxSeconds + 1.5) continue;
    prev.words = [...prev.words, ...cue.words];
    prev.text = joined;
    prev.end = cue.end;
    cues.splice(i, 1);
    i--;
  }

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const next = cues[i + 1];
    if (cue.end - cue.start < o.minSeconds) cue.end = cue.start + o.minSeconds;
    if (next && cue.end > next.start) cue.end = Math.max(cue.start + 0.2, next.start);
    if (cue.end <= cue.start) cue.end = cue.start + 0.2;
  }
  return cues;
}

function stamp(seconds: number, comma: boolean): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const f = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}${comma ? "," : "."}${p(f, 3)}`;
}

/** Wrap caption text onto at most two balanced lines. */
export function wrapCaption(text: string, lineLength = 42): string {
  if (text.length <= lineLength) return text;
  const words = text.split(" ");
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ").length;
    const b = words.slice(i).join(" ").length;
    const diff = Math.abs(a - b);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best > 0 ? words.slice(0, best).join(" ") + "\n" + words.slice(best).join(" ") : text;
}

export function toSrt(cues: readonly Cue[]): string {
  return cues
    .map((c, i) => `${i + 1}\n${stamp(c.start, true)} --> ${stamp(c.end, true)}\n${wrapCaption(c.text)}\n`)
    .join("\n");
}

export function toVtt(cues: readonly Cue[]): string {
  return (
    "WEBVTT\n\n" +
    cues.map((c, i) => `${i + 1}\n${stamp(c.start, false)} --> ${stamp(c.end, false)}\n${wrapCaption(c.text)}\n`).join("\n")
  );
}

/** Plain transcript: one paragraph per group of cues, broken at gaps of 2 s or more. */
export function toTxt(cues: readonly Cue[]): string {
  const paras: string[] = [];
  let cur: string[] = [];
  cues.forEach((c, i) => {
    if (i > 0 && c.start - cues[i - 1].end >= 2 && cur.length) {
      paras.push(cur.join(" "));
      cur = [];
    }
    cur.push(c.text);
  });
  if (cur.length) paras.push(cur.join(" "));
  return paras.join("\n\n") + (paras.length ? "\n" : "");
}

/** "BuildJamDec10.m4a" + "srt" -> "BuildJamDec10.srt". Falls back to "transcript". */
export function subtitleName(source: string | undefined, ext: "srt" | "vtt" | "txt"): string {
  const base = (source ?? "").split(/[\\/]/).pop() ?? "";
  const stem = base.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || "transcript";
  return `${stem}.${ext}`;
}

/** "12:34" or "1:02:03" for progress and cue labels. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "about 4 min left", "about 30 s left". */
export function etaText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 60) return `about ${Math.max(1, Math.round(seconds))} s left`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `about ${m} min left`;
  return `about ${Math.floor(m / 60)} h ${m % 60} min left`;
}
