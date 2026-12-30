/**
 * Minimal MP4/M4A/MOV reader for chunked audio decoding (/speech/).
 *
 * Reads the sample tables of the first audio track so the page can feed encoded AAC (or MP3) frames
 * to WebCodecs one at a time, instead of decoding a whole long recording into memory at once.
 * Only non-fragmented files are supported; anything else falls back to decodeAudioData.
 */

export interface Mp4Sample {
  offset: number;
  size: number;
  /** Presentation time in seconds, from the media timeline (edit list applied). */
  time: number;
}

export interface Mp4AudioTrack {
  codec: string;
  sampleRate: number;
  channels: number;
  /** Codec-specific data (AudioSpecificConfig for AAC), if present. */
  description?: Uint8Array;
  samples: Mp4Sample[];
  duration: number;
  hasVideo: boolean;
}

interface Box {
  type: string;
  start: number;
  body: number;
  end: number;
}

const latin1 = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

function* boxes(b: Uint8Array, start: number, end: number): Generator<Box> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o);
    const type = latin1(b, o + 4, 4);
    let body = o + 8;
    if (size === 1) {
      if (o + 16 > end) return;
      size = Number(v.getBigUint64(o + 8));
      body = o + 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < body - o || o + size > end) return;
    yield { type, start: o, body, end: o + size };
    o += size;
  }
}

function child(b: Uint8Array, parent: Box, type: string): Box | undefined {
  for (const c of boxes(b, parent.body, parent.end)) if (c.type === type) return c;
  return undefined;
}

function path(b: Uint8Array, parent: Box, types: string[]): Box | undefined {
  let cur: Box | undefined = parent;
  for (const t of types) {
    if (!cur) return undefined;
    cur = child(b, cur, t);
  }
  return cur;
}

/** True when the bytes look like an ISO base media / QuickTime file. */
export function isMp4(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  const t = latin1(b, 4, 4);
  return t === "ftyp" || t === "moov" || t === "mdat" || t === "free" || t === "wide" || t === "skip";
}

function findTop(b: Uint8Array, type: string): Box | undefined {
  for (const c of boxes(b, 0, b.length)) if (c.type === type) return c;
  return undefined;
}

export function isFragmentedMp4(b: Uint8Array): boolean {
  if (findTop(b, "moof")) return true;
  const moov = findTop(b, "moov");
  return !!moov && !!child(b, moov, "mvex");
}

/** Parse the audio track. Throws if the file isn't a supported MP4. */
export function parseMp4Audio(b: Uint8Array): Mp4AudioTrack {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const moov = findTop(b, "moov");
  if (!moov) throw new Error("no moov box");
  if (isFragmentedMp4(b)) throw new Error("fragmented MP4");

  let audio: Box | undefined;
  let hasVideo = false;
  for (const trak of boxes(b, moov.body, moov.end)) {
    if (trak.type !== "trak") continue;
    const hdlr = path(b, trak, ["mdia", "hdlr"]);
    if (!hdlr) continue;
    const handler = latin1(b, hdlr.body + 8, 4);
    if (handler === "vide") hasVideo = true;
    if (handler === "soun" && !audio) audio = trak;
  }
  if (!audio) throw new Error("no audio track");

  const mdhd = path(b, audio, ["mdia", "mdhd"]);
  const stbl = path(b, audio, ["mdia", "minf", "stbl"]);
  if (!mdhd || !stbl) throw new Error("missing mdhd or stbl");
  const mdhdVersion = b[mdhd.body];
  const timescale = mdhdVersion === 1 ? v.getUint32(mdhd.body + 20) : v.getUint32(mdhd.body + 12);
  if (!timescale) throw new Error("bad timescale");

  // Edit list: a leading empty edit delays the audio; a media start trims the encoder delay.
  let emptyEdit = 0;
  let mediaStart = 0;
  const elst = path(b, audio, ["edts", "elst"]);
  const mvhd = child(b, moov, "mvhd");
  if (elst && mvhd) {
    const movieTimescale = b[mvhd.body] === 1 ? v.getUint32(mvhd.body + 20) : v.getUint32(mvhd.body + 12);
    const version = b[elst.body];
    const count = v.getUint32(elst.body + 4);
    let o = elst.body + 8;
    for (let i = 0; i < count; i++) {
      let segment: number;
      let mediaTime: number;
      if (version === 1) {
        segment = Number(v.getBigUint64(o));
        mediaTime = Number(v.getBigInt64(o + 8));
        o += 20;
      } else {
        segment = v.getUint32(o);
        mediaTime = v.getInt32(o + 4);
        o += 12;
      }
      if (mediaTime === -1) emptyEdit += movieTimescale ? segment / movieTimescale : 0;
      else {
        mediaStart = mediaTime / timescale;
        break;
      }
    }
  }

  const stsd = child(b, stbl, "stsd");
  if (!stsd) throw new Error("missing stsd");
  // Sample entries are boxes themselves, so start after stsd's version/flags and entry count.
  const entry = [...boxes(b, stsd.body + 8, stsd.end)][0];
  if (!entry) throw new Error("missing sample entry");
  const format = entry.type;
  // AudioSampleEntry: 8 bytes sample entry + 8 reserved/version + 2 channels + 2 sample size + 4 reserved + 4 sample rate (16.16)
  const channels = v.getUint16(entry.body + 16);
  let sampleRate = v.getUint32(entry.body + 24) / 65536;
  let description: Uint8Array | undefined;
  let codec = "";
  if (format === "mp4a") {
    codec = "mp4a.40.2";
    // AudioSampleEntry: children start after the 28-byte fixed part; QuickTime versions 1 and 2 add fields.
    const version = v.getUint16(entry.body + 8);
    const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
    const kids: Box = { type: "mp4a", start: entry.start, body: entry.body + 28 + extra, end: entry.end };
    const esds = child(b, kids, "esds");
    if (esds) {
      const asc = parseEsds(b, esds);
      if (asc) {
        description = asc.bytes;
        codec = `mp4a.40.${asc.objectType || 2}`;
        if (asc.sampleRate) sampleRate = asc.sampleRate;
        // HE-AAC signals SBR; let the decoder decide from the config.
      }
    }
  } else if (format === ".mp3" || format === "mp3 ") {
    codec = "mp3";
  } else if (format === "Opus") {
    codec = "opus";
    const dops = child(b, { type: "Opus", start: entry.start, body: entry.body + 28, end: entry.end }, "dOps");
    if (dops) description = b.subarray(dops.body, dops.end);
  } else if (format === "fLaC") {
    codec = "flac";
    const dfla = child(b, { type: "fLaC", start: entry.start, body: entry.body + 28, end: entry.end }, "dfLa");
    if (dfla) description = b.subarray(dfla.body + 4, dfla.end);
  } else if (format === "alac") {
    codec = "alac";
  } else {
    codec = format.trim();
  }

  // Sample sizes
  const stsz = child(b, stbl, "stsz");
  if (!stsz) throw new Error("missing stsz");
  const fixed = v.getUint32(stsz.body + 4);
  const count = v.getUint32(stsz.body + 8);
  const sizes = new Uint32Array(count);
  for (let i = 0; i < count; i++) sizes[i] = fixed || v.getUint32(stsz.body + 12 + 4 * i);

  // Chunk offsets
  const stco = child(b, stbl, "stco");
  const co64 = child(b, stbl, "co64");
  const chunkBox = stco ?? co64;
  if (!chunkBox) throw new Error("missing stco");
  const chunkCount = v.getUint32(chunkBox.body + 4);
  const chunkOffsets = new Float64Array(chunkCount);
  for (let i = 0; i < chunkCount; i++) {
    chunkOffsets[i] = stco ? v.getUint32(chunkBox.body + 8 + 4 * i) : Number(v.getBigUint64(chunkBox.body + 8 + 8 * i));
  }

  // Sample to chunk
  const stsc = child(b, stbl, "stsc");
  if (!stsc) throw new Error("missing stsc");
  const stscCount = v.getUint32(stsc.body + 4);
  const stscEntries: { first: number; perChunk: number }[] = [];
  for (let i = 0; i < stscCount; i++) {
    const o = stsc.body + 8 + 12 * i;
    stscEntries.push({ first: v.getUint32(o), perChunk: v.getUint32(o + 4) });
  }

  // Decode times
  const stts = child(b, stbl, "stts");
  if (!stts) throw new Error("missing stts");
  const sttsCount = v.getUint32(stts.body + 4);
  const deltas = new Float64Array(count);
  {
    let s = 0;
    for (let i = 0; i < sttsCount && s < count; i++) {
      const n = v.getUint32(stts.body + 8 + 8 * i);
      const d = v.getUint32(stts.body + 12 + 8 * i);
      for (let k = 0; k < n && s < count; k++) deltas[s++] = d;
    }
  }

  const samples: Mp4Sample[] = [];
  let sample = 0;
  let dts = 0;
  for (let c = 0; c < chunkCount && sample < count; c++) {
    let perChunk = stscEntries.length ? stscEntries[stscEntries.length - 1].perChunk : 0;
    for (let e = 0; e < stscEntries.length; e++) {
      const next = stscEntries[e + 1];
      if (c + 1 >= stscEntries[e].first && (!next || c + 1 < next.first)) {
        perChunk = stscEntries[e].perChunk;
        break;
      }
    }
    let offset = chunkOffsets[c];
    for (let k = 0; k < perChunk && sample < count; k++, sample++) {
      const size = sizes[sample];
      samples.push({ offset, size, time: dts / timescale + emptyEdit - mediaStart });
      offset += size;
      dts += deltas[sample];
    }
  }
  const duration = dts / timescale;
  return { codec, sampleRate, channels, description, samples, duration, hasVideo };
}

const ASC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Find the DecoderSpecificInfo (AudioSpecificConfig) inside an esds box. */
function parseEsds(b: Uint8Array, esds: Box): { bytes: Uint8Array; objectType: number; sampleRate: number } | null {
  let o = esds.body + 4; // version/flags
  const end = esds.end;
  const readLen = () => {
    let len = 0;
    for (let i = 0; i < 4 && o < end; i++) {
      const c = b[o++];
      len = (len << 7) | (c & 0x7f);
      if (!(c & 0x80)) break;
    }
    return len;
  };
  while (o < end) {
    const tag = b[o++];
    const len = readLen();
    if (tag === 0x03) {
      // ES_Descriptor: ES_ID (2) + flags (1)
      const flags = b[o + 2];
      o += 3;
      if (flags & 0x80) o += 2;
      if (flags & 0x40) o += 1 + b[o];
      if (flags & 0x20) o += 2;
      continue;
    }
    if (tag === 0x04) {
      // DecoderConfigDescriptor: objectTypeIndication (1) + stream type (1) + buffer (3) + bitrates (8)
      o += 13;
      continue;
    }
    if (tag === 0x05) {
      const bytes = b.slice(o, o + len);
      let objectType = bytes[0] >> 3;
      let freqIndex = ((bytes[0] & 7) << 1) | (bytes[1] >> 7);
      let sampleRate = freqIndex === 15 ? ((bytes[1] & 0x7f) << 17) | (bytes[2] << 9) | (bytes[3] << 1) | (bytes[4] >> 7) : ASC_RATES[freqIndex] ?? 0;
      if (objectType === 31) objectType = 32 + (((bytes[0] & 7) << 3) | (bytes[1] >> 5));
      return { bytes, objectType, sampleRate };
    }
    o += len;
  }
  return null;
}
