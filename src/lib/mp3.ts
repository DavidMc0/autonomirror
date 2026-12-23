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
    bytes: Math.floor(((v1 ? 144 : 72) * kbps * 1000) / hz) + ((b[at + 2] >> 1) & 1),
    xingAt: 4 + (v1 ? (mono ? 17 : 32) : mono ? 9 : 17),
  };
}

const tagAt = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/**
 * True for an MP3 whose bitrate varies but which doesn't store its length. Browsers then guess
 * the length from the first part of the file, so times and seeking are wrong. A constant bitrate
 * needs no stored length. Anything that can't be read as an MP3 returns false.
 */
export async function lacksLength(file: Blob): Promise<boolean> {
  const read = async (from: number, length: number) => new Uint8Array(await file.slice(from, from + length).arrayBuffer());

  // Skip the ID3v2 tag, which can hold large cover art.
  const head = await read(0, 10);
  let pos = 0;
  if (head.length === 10 && tagAt(head, 0).startsWith("ID3")) {
    pos = 10 + ((head[6] & 127) << 21) + ((head[7] & 127) << 14) + ((head[8] & 127) << 7) + (head[9] & 127) + (head[5] & 0x10 ? 10 : 0);
  }

  let block = await read(pos, BLOCK_BYTES);
  // Two frames in a row, so stray bytes that look like a header don't count.
  let at = 0;
  let first: Frame | undefined;
  for (; at < Math.min(block.length, MAX_SYNC_SEARCH); at++) {
    first = readFrame(block, at);
    if (first && readFrame(block, at + first.bytes)) break;
    first = undefined;
  }
  if (!first) return false;

  const xing = tagAt(block, at + first.xingAt);
  if (xing === "Xing" || xing === "Info") return (block[at + first.xingAt + 7] & 1) === 0; // bit 0: frame count present
  if (tagAt(block, at + 36) === "VBRI") return false;

  for (const end = pos + MAX_SCAN_BYTES; pos + at < end; ) {
    if (at + 4 > block.length) {
      pos += at;
      at = 0;
      block = await read(pos, BLOCK_BYTES);
    }
    const frame = readFrame(block, at);
    if (!frame) return false; // The end, or a tag after the audio.
    if (frame.kbps !== first.kbps) return true;
    at += frame.bytes;
  }
  return false;
}
