/**
 * Decode audio to 16 kHz mono in pieces (/speech/), so long recordings never sit in memory as
 * full-rate PCM.
 *
 * - MP4/M4A/MOV with AAC: the sample table (lib/mp4.ts) gives each encoded frame; WebCodecs
 *   AudioDecoder decodes a window of frames at a time, and each window is mixed to mono and
 *   resampled to 16 kHz straight away.
 * - Everything else (and browsers without AudioDecoder): decodeAudioData on the whole file, then
 *   resample to 16 kHz mono and drop the full-rate buffer.
 */

import { parseMp4Audio, isMp4, type Mp4AudioTrack } from "./mp4";

export const TARGET_RATE = 16000;

export interface DecodePiece {
  /** 16 kHz mono samples. */
  pcm: Float32Array;
  /** Start time of this piece in the media, seconds. */
  start: number;
}

export interface DecodeResult {
  method: "webcodecs" | "decodeAudioData";
  duration: number;
  hasVideo: boolean;
}

export class DecodeError extends Error {}

/** Streaming mono downmix + linear resampling to 16 kHz, keeping state across pieces. */
export class Resampler {
  private readonly ratio: number;
  private prev = 0;
  private pos = 0; // next output position in input samples, relative to this buffer (negative reads prev)
  private started = false;

  constructor(
    inputRate: number,
    outputRate = TARGET_RATE,
  ) {
    this.ratio = inputRate / outputRate;
  }

  static mono(channels: Float32Array[]): Float32Array {
    if (channels.length === 1) return channels[0];
    const n = channels[0].length;
    const out = new Float32Array(n);
    for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i];
    for (let i = 0; i < n; i++) out[i] /= channels.length;
    return out;
  }

  process(input: Float32Array): Float32Array {
    if (!input.length) return new Float32Array(0);
    if (!this.started) {
      this.started = true;
      this.prev = input[0];
    }
    const out: number[] = [];
    let t = this.pos;
    while (Math.floor(t) + 1 < input.length) {
      const i = Math.floor(t);
      const f = t - i;
      const a = i < 0 ? this.prev : input[i];
      const b = input[i + 1];
      out.push(a + (b - a) * f);
      t += this.ratio;
    }
    this.prev = input[input.length - 1];
    this.pos = t - input.length;
    return Float32Array.from(out);
  }
}

function audioDecoderAvailable(): boolean {
  return typeof (globalThis as { AudioDecoder?: unknown }).AudioDecoder === "function";
}

async function mp4Track(bytes: Uint8Array): Promise<Mp4AudioTrack | null> {
  if (!isMp4(bytes) || !audioDecoderAvailable()) return null;
  let track: Mp4AudioTrack;
  try {
    track = parseMp4Audio(bytes);
  } catch {
    return null;
  }
  if (!/^mp4a\.40\.(2|5|29)$/.test(track.codec) && track.codec !== "mp3") return null;
  if (!track.samples.length) return null;
  try {
    const support = await AudioDecoder.isConfigSupported({
      codec: track.codec,
      sampleRate: track.sampleRate,
      numberOfChannels: track.channels,
      ...(track.description ? { description: track.description } : {}),
    });
    if (!support.supported) return null;
  } catch {
    return null;
  }
  return track;
}

/** Duration and video flag without decoding, when the container tells us. */
export function peekMp4(bytes: Uint8Array): { duration: number; hasVideo: boolean } | null {
  if (!isMp4(bytes)) return null;
  try {
    const t = parseMp4Audio(bytes);
    return { duration: t.duration, hasVideo: t.hasVideo };
  } catch {
    return null;
  }
}

/**
 * Decode `bytes` and call `onPiece` with successive 16 kHz mono pieces, in order.
 * `onPiece` may be async; decoding waits for it, which keeps memory bounded.
 */
export async function decodeInPieces(
  bytes: Uint8Array,
  onPiece: (piece: DecodePiece) => Promise<void> | void,
  options: {
    signal?: AbortSignal;
    pieceSeconds?: number;
    onStart?: (info: { method: DecodeResult["method"]; duration: number | null; hasVideo: boolean }) => void;
  } = {},
): Promise<DecodeResult> {
  const pieceSeconds = options.pieceSeconds ?? 30;
  const track = await mp4Track(bytes);
  if (track) {
    options.onStart?.({ method: "webcodecs", duration: track.duration, hasVideo: track.hasVideo });
    const duration = await decodeMp4(bytes, track, onPiece, pieceSeconds, options.signal);
    return { method: "webcodecs", duration, hasVideo: track.hasVideo };
  }
  options.onStart?.({ method: "decodeAudioData", duration: null, hasVideo: false });
  return decodeWhole(bytes, onPiece, pieceSeconds, options.signal);
}

async function decodeMp4(
  bytes: Uint8Array,
  track: Mp4AudioTrack,
  onPiece: (piece: DecodePiece) => Promise<void> | void,
  pieceSeconds: number,
  signal?: AbortSignal,
): Promise<number> {
  const pieceSamples = Math.round(pieceSeconds * TARGET_RATE);
  let resampler: Resampler | null = null;
  let pending: Float32Array[] = [];
  let pendingLength = 0;
  let emitted = 0;
  let failure: Error | null = null;

  const decoder = new AudioDecoder({
    output: (data: AudioData) => {
      try {
        const channels: Float32Array[] = [];
        for (let c = 0; c < data.numberOfChannels; c++) {
          const buf = new Float32Array(data.numberOfFrames);
          data.copyTo(buf, { planeIndex: c, format: "f32-planar" });
          channels.push(buf);
        }
        if (!resampler) resampler = new Resampler(data.sampleRate);
        const out = resampler.process(Resampler.mono(channels));
        pending.push(out);
        pendingLength += out.length;
      } catch (err) {
        failure = err as Error;
      } finally {
        data.close();
      }
    },
    error: (e: DOMException) => {
      failure = e;
    },
  });
  decoder.configure({
    codec: track.codec,
    sampleRate: track.sampleRate,
    numberOfChannels: track.channels,
    ...(track.description ? { description: track.description } : {}),
  });

  const take = (n: number): Float32Array => {
    const out = new Float32Array(Math.min(n, pendingLength));
    let o = 0;
    while (o < out.length) {
      const head = pending[0];
      const k = Math.min(head.length, out.length - o);
      out.set(head.subarray(0, k), o);
      o += k;
      if (k === head.length) pending.shift();
      else pending[0] = head.subarray(k);
    }
    pendingLength -= out.length;
    return out;
  };

  const emitReady = async (all: boolean) => {
    while (pendingLength >= pieceSamples || (all && pendingLength > 0)) {
      const pcm = take(pendingLength < pieceSamples ? pendingLength : pieceSamples);
      const start = emitted / TARGET_RATE;
      emitted += pcm.length;
      await onPiece({ pcm, start });
    }
  };

  try {
    for (let i = 0; i < track.samples.length; i++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (failure) throw failure;
      const s = track.samples[i];
      if (s.offset + s.size > bytes.length) break;
      decoder.decode(
        new EncodedAudioChunk({
          type: "key",
          timestamp: Math.round(s.time * 1e6),
          data: bytes.subarray(s.offset, s.offset + s.size),
        }),
      );
      if (decoder.decodeQueueSize > 64) await decoder.flush();
      if (pendingLength >= pieceSamples) await emitReady(false);
      if (i % 2000 === 1999) await new Promise((r) => setTimeout(r, 0));
    }
    await decoder.flush();
    if (failure) throw failure;
    await emitReady(true);
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
  return emitted / TARGET_RATE || track.duration;
}

async function decodeWhole(
  bytes: Uint8Array,
  onPiece: (piece: DecodePiece) => Promise<void> | void,
  pieceSeconds: number,
  signal?: AbortSignal,
): Promise<DecodeResult> {
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    // decodeAudioData detaches the buffer it is given, so hand it a copy and keep the file for playback.
    decoded = await ctx.decodeAudioData(bytes.slice().buffer);
  } catch {
    throw new DecodeError("This browser couldn't decode the audio in that file.");
  } finally {
    void ctx.close();
  }
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const off = new OfflineAudioContext(1, frames, TARGET_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const pcm = rendered.getChannelData(0);
  const duration = decoded.duration;
  // Let the full-rate decoded audio go.
  src.buffer = null;
  const pieceSamples = Math.round(pieceSeconds * TARGET_RATE);
  for (let o = 0; o < pcm.length; o += pieceSamples) {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    await onPiece({ pcm: pcm.slice(o, Math.min(pcm.length, o + pieceSamples)), start: o / TARGET_RATE });
  }
  return { method: "decodeAudioData", duration, hasVideo: false };
}
