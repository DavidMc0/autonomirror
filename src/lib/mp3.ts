/** Enough to see the bitrate change, even after a long quiet start. */
const MAX_SCAN_BYTES = 32 * 1024 * 1024;
const BLOCK_BYTES = 1024 * 1024;
/** Junk allowed between the ID3 tag and the first frame. */
const MAX_SYNC_SEARCH = 64 * 1024;

const V1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const V1_HZ = [44100, 48000, 32000];

interface Frame {
  kbps: number;
  hz: number;
  bytes: number;
  /** Where a Xing or Info header sits in the frame, after its stereo data. */
  xingAt: number;
}

/** Read a Layer III frame header, or undefined if there isn't one here. */
function readFrame(b: Uint8Array, at: number): Frame | undefined {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return undefined;
  const version = (b[at + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layer = (b[at + 1] >> 1) & 3; // 1 = Layer III
  const rate = (b[at + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || rate === 3) return undefined;
  const v1 = version === 3;
  const kbps = (v1 ? V1_KBPS : V2_KBPS)[b[at + 2] >> 4];
  if (!kbps) return undefined;
  const hz = V1_HZ[rate] / (v1 ? 1 : version === 2 ? 2 : 4);
  const mono = b[at + 3] >> 6 === 3;
  return {
    kbps,
    hz,
    bytes: Math.floor(((v1 ? 144 : 72) * kbps * 1000) / hz) + ((b[at + 2] >> 1) & 1),
    xingAt: 4 + (v1 ? (mono ? 17 : 32) : mono ? 9 : 17),
  };
}

const tagAt = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

const read = async (file: Blob, from: number, length: number) =>
  new Uint8Array(await file.slice(from, from + length).arrayBuffer());

/** Index of the next frame in `b` from `at`: two in a row, so stray bytes that look like a header don't count. */
function findFrame(b: Uint8Array, at: number): number {
  for (const end = Math.min(b.length, at + MAX_SYNC_SEARCH); at < end; at++) {
    const frame = readFrame(b, at);
    if (frame && readFrame(b, at + frame.bytes)) return at;
  }
  return -1;
}

interface Start {
  /** Where the first frame is in the file. */
  at: number;
  frame: Frame;
  /** The first frame holds a header rather than audio. */
  header?: "complete" | "no-length";
}

async function findStart(file: Blob): Promise<Start | undefined> {
  // Skip the ID3v2 tag, which can hold large cover art.
  const head = await read(file, 0, 10);
  let pos = 0;
  if (head.length === 10 && tagAt(head, 0).startsWith("ID3")) {
    pos = 10 + ((head[6] & 127) << 21) + ((head[7] & 127) << 14) + ((head[8] & 127) << 7) + (head[9] & 127) + (head[5] & 0x10 ? 10 : 0);
  }
  const block = await read(file, pos, 2 * MAX_SYNC_SEARCH);
  const at = findFrame(block, 0);
  if (at < 0) return undefined;
  const frame = readFrame(block, at)!;
  const start: Start = { at: pos + at, frame };
  const xing = tagAt(block, at + frame.xingAt);
  // Flag bit 0: the header includes the number of frames.
  if (xing === "Xing" || xing === "Info") start.header = block[at + frame.xingAt + 7] & 1 ? "complete" : "no-length";
  else if (tagAt(block, at + 36) === "VBRI") start.header = "complete";
  return start;
}

/**
 * True for an MP3 whose bitrate varies but which doesn't store its length. Browsers then guess
 * the length from the first part of the file, so times and seeking are wrong. A constant bitrate
 * needs no stored length. Anything that can't be read as an MP3 returns false.
 */
export async function lacksLength(file: Blob): Promise<boolean> {
  const start = await findStart(file);
  if (!start || start.header === "complete") return false;
  if (start.header === "no-length") return true;
  let pos = start.at;
  let at = 0;
  let block = await read(file, pos, BLOCK_BYTES);
  for (const end = pos + MAX_SCAN_BYTES; pos + at < end; ) {
    if (at + 4 > block.length) {
      pos += at;
      at = 0;
      block = await read(file, pos, BLOCK_BYTES);
    }
    const frame = readFrame(block, at);
    if (!frame) return false; // The end, or a tag after the audio.
    if (frame.kbps !== start.frame.kbps) return true;
    at += frame.bytes;
  }
  return false;
}

/**
 * The same MP3 with a Xing header: a silent frame holding the number of frames and a table for
 * seeking. The audio is copied as it is. Returns undefined if the file is too irregular to measure.
 */
export async function addLength(file: File): Promise<File | undefined> {
  const start = await findStart(file);
  if (!start || start.header === "complete") return undefined;
  // A header without a length is replaced.
  const audioAt = start.at + (start.header ? start.frame.bytes : 0);

  const offsets: number[] = [];
  let pos = audioAt;
  let at = 0;
  let block = await read(file, pos, BLOCK_BYTES);
  /** End of the last whole frame. */
  let audioEnd = audioAt;
  for (;;) {
    // Keep enough in hand to search past a damaged part.
    if (at + 2 * MAX_SYNC_SEARCH > block.length && pos + block.length < file.size) {
      pos += at;
      at = 0;
      block = await read(file, pos, BLOCK_BYTES);
    }
    const frame = readFrame(block, at);
    if (!frame) {
      const next = findFrame(block, at);
      if (next < 0) break; // The end, or a tag after the audio.
      at = next;
      continue;
    }
    if (frame.hz !== start.frame.hz) return undefined;
    if (pos + at + frame.bytes > file.size) break;
    offsets.push(pos + at - audioAt);
    at += frame.bytes;
    audioEnd = pos + at;
  }
  // A tag at the end is small. Anything bigger means part of the audio couldn't be followed.
  if (!offsets.length || file.size - audioEnd > Math.max(MAX_SYNC_SEARCH, (file.size - audioAt) / 20)) return undefined;

  const header = xingFrame(await read(file, start.at, 4), offsets, audioEnd - audioAt);
  return new File([file.slice(0, start.at), header, file.slice(audioAt)], file.name, { type: file.type, lastModified: file.lastModified });
}

function xingFrame(like: Uint8Array, offsets: number[], audioBytes: number): Uint8Array<ArrayBuffer> {
  // The same kind of frame as the audio, without a checksum or padding, at the lowest bitrate with room.
  const h = Uint8Array.of(0xff, like[1] | 1, 0, like[3]);
  let frame: Frame | undefined;
  for (let rate = 1; rate < 15; rate++) {
    h[2] = (rate << 4) | (like[2] & 0x0c);
    frame = readFrame(h, 0)!;
    if (frame.bytes >= frame.xingAt + 120) break;
  }
  const { bytes, xingAt } = frame!;
  const out = new Uint8Array(bytes);
  out.set(h);
  out.set(new TextEncoder().encode("Xing"), xingAt);
  const view = new DataView(out.buffer);
  view.setUint32(xingAt + 4, 7); // has frame count, byte count and seek table
  view.setUint32(xingAt + 8, offsets.length);
  view.setUint32(xingAt + 12, bytes + audioBytes);
  // For each percent of the playing time, how far through the bytes it is, out of 256.
  for (let i = 0; i < 100; i++) {
    const offset = bytes + offsets[Math.floor((i / 100) * offsets.length)];
    out[xingAt + 16 + i] = Math.min(255, Math.floor((offset / (bytes + audioBytes)) * 256));
  }
  return out;
}
