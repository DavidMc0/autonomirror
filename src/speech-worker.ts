/**
 * TinyASR recognition worker for /speech/.
 *
 * Adapted from the worker in TinyASR's web demo (https://github.com/dkaraush/tinyasr, web/index.html,
 * Apache-2.0; see public/speech/tinyasr/LICENSE-tinyasr and public/speech/NOTICE.md). It runs the single-threaded
 * WebAssembly build, so it needs no SharedArrayBuffer and no COOP/COEP headers (GitHub Pages can't
 * set them). All session logic (streaming, re-decodes, Silero VAD, end of turn) is in the library.
 */

interface TinyAsrExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_clock(): number;
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_set_para(m: number, para: number, paraLen: number, err: number, errLen: number): number;
  tinyasr_session_new(m: number, lang: number, clock: number, beam: number, reserved: number, err: number, errLen: number): number;
  tinyasr_session_push(s: number, pcm: number, n: number): number;
  tinyasr_session_finish(s: number): number;
  tinyasr_session_free(s: number): void;
  tinyasr_file_new(m: number, lang: number, beam: number, err: number, errLen: number): number;
  tinyasr_file_push(f: number, pcm: number, n: number): void;
  tinyasr_file_finish(f: number): void;
  tinyasr_file_next(f: number): number;
  tinyasr_file_position(f: number): number;
  tinyasr_file_lang(f: number): number;
  tinyasr_file_free(f: number): void;
}

type InMessage =
  | { type: "init"; wasm: ArrayBuffer | null; wasmRelaxed: ArrayBuffer | null; vad: ArrayBuffer; para: ArrayBuffer | null }
  | { type: "model"; buf: ArrayBuffer }
  | { type: "start"; lang: string }
  | { type: "audio"; x: Float32Array }
  | { type: "stop" }
  | { type: "file"; x: Float32Array; lang: string }
  | { type: "file-begin"; lang: string; id: number }
  | { type: "file-chunk"; x: Float32Array; id: number }
  | { type: "file-end"; id: number }
  | { type: "file-cancel"; id: number };

const post = (message: unknown, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(message, transfer);

// Beam width of the full-context pass: 1 = greedy, as in TinyASR's demo (beam 4 is ~20% slower in wasm).
const BEAM = 1;
const SAMPLE_RATE = 16000;

let x: TinyAsrExports;
let models = 0;
let session = 0;
let vad: Uint8Array;
// Streaming file transcription: one tinyasr file object fed piece by piece, so long recordings
// can be decoded and transcribed a segment at a time and cancelled between pieces.
let fileJob: { id: number; f: number; samples: number; started: number; cancelled: boolean } | null = null;

function drainFile(job: { f: number }): void {
  for (let r = x.tinyasr_file_next(job.f); r; r = x.tinyasr_file_next(job.f)) {
    post({ type: "events", ev: [{ type: "commit", words: JSON.parse(str(r) ?? "[]") }] });
    post({ type: "progress", position: x.tinyasr_file_position(job.f) });
  }
}

function dropFileJob(): void {
  if (!fileJob) return;
  x.tinyasr_file_free(fileJob.f);
  fileJob = null;
}
let para: Uint8Array | null = null;

const mem = () => new Uint8Array(x.memory.buffer);

function str(p: number): string | null {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

function put(b: Uint8Array): [number, number] {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}

function cstr(s: string): [number, number] {
  return put(new TextEncoder().encode(s + "\0"));
}

function withPcm<T>(a: Float32Array, f: (p: number) => T): T {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(x.memory.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x.tinyasr_dealloc(p, a.length * 4);
  }
}

async function instantiate(m: Extract<InMessage, { type: "init" }>): Promise<{ ex: TinyAsrExports; relaxed: boolean } | null> {
  const env = { now: () => performance.now() / 1000 };
  if (m.wasmRelaxed) {
    try {
      const ex = new WebAssembly.Instance(new WebAssembly.Module(m.wasmRelaxed), { env }).exports;
      return { ex: ex as unknown as TinyAsrExports, relaxed: true };
    } catch {
      // No relaxed SIMD in this browser: use the plain SIMD build.
    }
  }
  if (!m.wasm) return null;
  const ex = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env }).exports;
  return { ex: ex as unknown as TinyAsrExports, relaxed: false };
}

function loadModel(buf: ArrayBuffer): void {
  if (models) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  x.tinyasr_dealloc(a[0], a[1]);
  x.tinyasr_dealloc(v[0], v[1]);
  const e = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load the speech model");
  if (para) {
    const pb = put(para);
    const pe = x.tinyasr_alloc(256);
    x.tinyasr_set_para(m, pb[0], pb[1], pe, 256);
    x.tinyasr_dealloc(pb[0], pb[1]);
    x.tinyasr_dealloc(pe, 256);
  }
  models = m;
}

function create(make: (lang: number, err: number, n: number) => number, lang: string): number {
  const l = cstr(lang || "en");
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = make(l[0], err, 512);
  const e = str(err);
  x.tinyasr_dealloc(l[0], l[1]);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}

function stopSession(): void {
  if (!session) return;
  post({ type: "events", ev: JSON.parse(str(x.tinyasr_session_finish(session)) ?? "[]") });
  x.tinyasr_session_free(session);
  session = 0;
}

self.onmessage = async (ev: MessageEvent<InMessage>) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      para = m.para ? new Uint8Array(m.para) : null;
      const instance = await instantiate(m);
      if (!instance) {
        // The page sent only the relaxed build and it didn't start here: ask for the plain one.
        post({ type: "need-plain-wasm" });
        return;
      }
      const { ex, relaxed } = instance;
      x = ex;
      post({ type: "ready", relaxed });
    } else if (m.type === "model") {
      const t = performance.now();
      loadModel(m.buf);
      post({ type: "loaded", ms: performance.now() - t });
    } else if (m.type === "start") {
      stopSession();
      session = create((l, err, n) => x.tinyasr_session_new(models, l, x.tinyasr_clock(), BEAM, 0, err, n), m.lang);
      post({ type: "started" });
    } else if (m.type === "audio") {
      if (session) {
        const s = session;
        post({ type: "events", ev: JSON.parse(str(withPcm(m.x, (p) => x.tinyasr_session_push(s, p, m.x.length))) ?? "[]") });
      }
    } else if (m.type === "stop") {
      stopSession();
      post({ type: "stopped" });
    } else if (m.type === "file") {
      stopSession();
      dropFileJob();
      const t = performance.now();
      const totalSec = m.x.length / SAMPLE_RATE;
      const f = create((l, err, n) => x.tinyasr_file_new(models, l, BEAM, err, n), m.lang);
      const drain = () => {
        for (let r = x.tinyasr_file_next(f); r; r = x.tinyasr_file_next(f)) {
          post({ type: "events", ev: [{ type: "commit", words: JSON.parse(str(r) ?? "[]") }] });
          post({
            type: "progress",
            done: totalSec > 0 ? Math.min(1, x.tinyasr_file_position(f) / totalSec) : 1,
          });
        }
      };
      for (let off = 0; off < m.x.length; off += 5 * SAMPLE_RATE) {
        const ch = m.x.subarray(off, Math.min(off + 5 * SAMPLE_RATE, m.x.length));
        withPcm(ch, (p) => x.tinyasr_file_push(f, p, ch.length));
        drain();
      }
      x.tinyasr_file_finish(f);
      drain();
      const lang = str(x.tinyasr_file_lang(f));
      x.tinyasr_file_free(f);
      post({ type: "filedone", seconds: totalSec, elapsed: (performance.now() - t) / 1000, lang });
    } else if (m.type === "file-begin") {
      stopSession();
      dropFileJob();
      const f = create((l, err, n) => x.tinyasr_file_new(models, l, BEAM, err, n), m.lang);
      fileJob = { id: m.id, f, samples: 0, started: performance.now(), cancelled: false };
      post({ type: "file-begun", id: m.id });
    } else if (m.type === "file-chunk") {
      const job = fileJob;
      if (!job || job.id !== m.id) return;
      // 5 s pieces, yielding between them so a cancel message can be handled.
      for (let off = 0; off < m.x.length; off += 5 * SAMPLE_RATE) {
        if (job.cancelled) break;
        const ch = m.x.subarray(off, Math.min(off + 5 * SAMPLE_RATE, m.x.length));
        withPcm(ch, (p) => x.tinyasr_file_push(job.f, p, ch.length));
        job.samples += ch.length;
        drainFile(job);
        await new Promise((r) => setTimeout(r, 0));
      }
      if (job.cancelled) {
        dropFileJob();
        post({ type: "file-cancelled", id: m.id });
      } else {
        post({ type: "file-chunk-done", id: m.id });
      }
    } else if (m.type === "file-end") {
      const job = fileJob;
      if (!job || job.id !== m.id) return;
      if (job.cancelled) {
        dropFileJob();
        post({ type: "file-cancelled", id: m.id });
        return;
      }
      x.tinyasr_file_finish(job.f);
      drainFile(job);
      const lang = str(x.tinyasr_file_lang(job.f));
      const seconds = job.samples / SAMPLE_RATE;
      const elapsed = (performance.now() - job.started) / 1000;
      dropFileJob();
      post({ type: "filedone", seconds, elapsed, lang, id: m.id });
    } else if (m.type === "file-cancel") {
      if (fileJob && fileJob.id === m.id) {
        // If a chunk is being processed, it notices between pieces; otherwise drop the job now.
        fileJob.cancelled = true;
      }
    }
  } catch (err) {
    post({ type: "error", text: String((err as Error)?.stack || err) });
  }
};
