import "./styles.css";
import "./generator.css";
import "./ai.css";
import "./speech.css";
import { $, bindCopy } from "./lib/ui";
import { initThemeToggle } from "./lib/theme";
import { SPEECH_ASSETS, SPEECH_SAMPLES, isSpeechLanguage, type SpeechLanguage } from "./lib/speech-config";
import { renderSpeechSamples } from "./lib/speech-samples";
import { supportsRelaxedSimd } from "./lib/speech-assets";
import {
  Transcript,
  formatMb,
  gunzipIfNeeded,
  loadSpeechAsset,
  progressPercent,
  type DownloadProgress,
  type SpeechEvent,
  type SpeechWord,
} from "./lib/speech";
import { extractAddress } from "./lib/address";
import { formatBytes } from "./lib/format";
import { fetchAutonomiFile, SpeechFetchError } from "./lib/speech-fetch";
import { describeUnknown, sniffMedia, type MediaKind } from "./lib/media-sniff";
import { decodeInPieces, peekMp4 } from "./lib/audio-decode";
import {
  clock,
  etaText,
  groupCues,
  subtitleName,
  timedWords,
  toSrt,
  toTxt,
  toVtt,
  type Cue,
  type TimedWord,
} from "./lib/subtitles";

initThemeToggle();

const panel = $("panel");
const micBtn = $<HTMLButtonElement>("mic");
const fileInput = $<HTMLInputElement>("file");
const fileLabel = $<HTMLLabelElement>("file-label");
const langSelect = $<HTMLSelectElement>("lang");
const clearBtn = $<HTMLButtonElement>("clear");
const copyBtn = $<HTMLButtonElement>("copy");
const statusEl = $("status");
const dlBox = $("download");
const dlText = $("download-text");
const dlBar = $<HTMLProgressElement>("download-bar");
const out = $("transcript");
const finalEl = $("transcript-final");
const pendingEl = $("transcript-pending");
const emptyEl = $("transcript-empty");
const cuesEl = $("cues");
const hintEl = $("transcript-hint");
const player = $<HTMLAudioElement>("player");
const video = $<HTMLVideoElement>("video");
const videoTrack = $<HTMLTrackElement>("video-track");
const mediaBox = $("media");
const ccLabel = $("cc-label");
const ccBox = $<HTMLInputElement>("cc");
const jobBox = $("job");
const jobText = $("job-text");
const jobSub = $("job-sub");
const jobBar = $<HTMLProgressElement>("job-bar");
const jobCancel = $<HTMLButtonElement>("job-cancel");
const exportsBox = $("exports");
const shareBtn = $<HTMLButtonElement>("share");
const antForm = $<HTMLFormElement>("ant-form");
const antAddr = $<HTMLInputElement>("ant-addr");
const antName = $<HTMLInputElement>("ant-name");
const antGo = $<HTMLButtonElement>("ant-go");
const antConfirm = $("ant-confirm");
const antConfirmText = $("ant-confirm-text");
const antConfirmGo = $<HTMLButtonElement>("ant-confirm-go");
const antConfirmNo = $<HTMLButtonElement>("ant-confirm-no");

type State = "idle" | "fetching" | "decoding" | "transcribing" | "done" | "error";
type Source = "record" | "file" | "autonomi";

const transcript = new Transcript();
let worker: Worker | null = null;
let engineReady = false;
let modelLoaded = false;
let modelLoading: Promise<void> | null = null;
let recording: Mic | null = null;
let starting = false;
let engineFailed = false;
let state: State = "idle";

/** The job in progress, if any. */
let job: Job | null = null;
let jobSeq = 0;

interface Job {
  id: number;
  source: Source;
  name: string;
  address?: string;
  controller: AbortController;
  cancelled: boolean;
  words: TimedWord[];
  cues: Cue[];
  mediaUrl?: string;
  trackUrl?: string;
  kind?: MediaKind;
  isVideo: boolean;
  startedAt: number;
  fetchSeconds?: number;
  decodeSeconds?: number;
  transcribeSeconds?: number;
  duration?: number;
  method?: string;
  waiter?: { resolve: (m: WorkerMessage) => void; reject: (e: Error) => void };
}

type WorkerMessage = { type: string; [k: string]: unknown };

type Mic = { stream: MediaStream; ctx: AudioContext; chunks: Float32Array[]; startedAt: number };

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function setState(next: State): void {
  state = next;
  panel.dataset.state = next;
  out.dataset.state = next;
}

const working = () => state === "fetching" || state === "decoding" || state === "transcribing" || starting || !!recording;

// ---------------------------------------------------------------- rendering

let cueNodes: { cue: Cue; el: HTMLElement }[] = [];

function render(): void {
  if (cueNodes.length && !recording) {
    emptyEl.hidden = true;
    finalEl.textContent = "";
    pendingEl.textContent = "";
  } else {
    const { final, pending } = transcript.liveParts();
    const empty = !final && !pending;
    emptyEl.hidden = !empty;
    finalEl.textContent = final;
    pendingEl.textContent = pending;
    if (recording || final || pending) out.scrollTop = out.scrollHeight;
  }
  const hasText = currentText().length > 0;
  copyBtn.disabled = !hasText;
  clearBtn.disabled = (!hasText && !cueNodes.length) || working();
}

function currentText(): string {
  if (job?.cues.length && !recording) return job.cues.map((c) => c.text).join(" ");
  const { final, pending } = transcript.liveParts();
  return (final + pending).trim();
}

function setControls(): void {
  const busy = working();
  micBtn.disabled = !engineReady || busy;
  const loading = (!engineReady && !engineFailed) || starting;
  micBtn.classList.toggle("is-loading", loading);
  micBtn.setAttribute("aria-busy", String(loading));
  if (!recording) micBtn.textContent = loading ? (engineReady ? "Starting…" : "Loading…") : "● Record";
  fileInput.disabled = !engineReady || busy;
  fileLabel.classList.toggle("is-disabled", fileInput.disabled);
  fileLabel.setAttribute("aria-disabled", String(fileInput.disabled));
  antGo.disabled = !engineReady || busy;
  antAddr.disabled = busy;
  antName.disabled = busy;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".speech-sample")) b.disabled = busy;
  langSelect.disabled = busy;
  for (const t of tabs) t.disabled = busy;
}

function language(): SpeechLanguage {
  return isSpeechLanguage(langSelect.value) ? langSelect.value : "en";
}

function showDownload(text: string, loaded?: number, total?: number | null): void {
  dlBox.hidden = false;
  dlText.textContent = text;
  if (loaded === undefined) {
    dlBar.hidden = true;
    return;
  }
  dlBar.hidden = false;
  const pct = progressPercent(loaded, total ?? null);
  if (pct === null) dlBar.removeAttribute("value");
  else dlBar.value = pct;
}

function showJob(text: string, fraction: number | null, sub = ""): void {
  jobBox.hidden = false;
  jobText.textContent = text;
  jobSub.textContent = sub;
  if (fraction === null) jobBar.removeAttribute("value");
  else jobBar.value = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
}

// ---------------------------------------------------------------- tabs

const tabs = [$<HTMLButtonElement>("tab-record"), $<HTMLButtonElement>("tab-file"), $<HTMLButtonElement>("tab-autonomi")];
const panels: Record<Source, HTMLElement> = {
  record: $("source-record"),
  file: $("source-file"),
  autonomi: $("source-autonomi"),
};

function selectSource(source: Source, focus = false): void {
  for (const t of tabs) {
    const on = t.id === `tab-${source}`;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  }
  for (const [k, el] of Object.entries(panels)) el.hidden = k !== source;
}

tabs.forEach((t, i) => {
  t.addEventListener("click", () => selectSource(t.id.replace("tab-", "") as Source));
  t.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    selectSource(next.id.replace("tab-", "") as Source, true);
  });
});

// ---------------------------------------------------------------- engine

const backupNotice = $("model-source-notice");

/** Remember where each speech file came from, and tell the user if a backup copy was needed. */
function noteSource(name: keyof typeof SPEECH_ASSETS, p: DownloadProgress): void {
  if (!p.origin) return;
  panel.dataset["source" + name[0].toUpperCase() + name.slice(1)] = p.origin;
  if (p.origin === "backup") {
    backupNotice.textContent = "Some speech files couldn't be loaded from Autonomi, so the backup copy from get.autonomirror.com was used.";
    backupNotice.hidden = false;
  }
}

let usePlainWasm = false;

function startEngine(): void {
  worker = new Worker(new URL("./speech-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = onWorker;
  worker.onerror = (e) => setStatus("Speech engine error: " + e.message);
  const page = location.href;
  const t0 = performance.now();
  const parts = new Map<string, DownloadProgress>();
  const chosen: keyof typeof SPEECH_ASSETS = usePlainWasm || !supportsRelaxedSimd() ? "wasm" : "wasmRelaxed";
  const active = new Set<keyof typeof SPEECH_ASSETS>([chosen, "vad", "para"]);

  const renderProgress = () => {
    let loaded = 0;
    let total = 0;
    const origins = new Set<string>();
    for (const name of active) {
      const src = SPEECH_ASSETS[name];
      const p = parts.get(name);
      loaded += p ? p.loaded : 0;
      total += (p && p.total) || (src.kind === "autonomi" ? src.size : 0);
      if (p && p.origin) origins.add(p.origin);
    }
    const from = origins.has("backup") ? " (backup copy)" : origins.size === 1 && origins.has("cache") ? " from this browser's cache" : " from Autonomi";
    const pct = progressPercent(loaded, total);
    showDownload(
      "Loading the speech engine" + from + "… " + formatMb(loaded) + (total ? " / " + formatMb(total) : "") + (pct !== null ? " (" + pct + "%)" : ""),
      loaded,
      total,
    );
  };

  const load = (name: keyof typeof SPEECH_ASSETS): Promise<ArrayBuffer> =>
    loadSpeechAsset(SPEECH_ASSETS[name], page, (p) => {
      noteSource(name, p);
      parts.set(name, p);
      renderProgress();
    });

  const plain = () => {
    active.delete("wasmRelaxed");
    active.add("wasm");
    return load("wasm").then((wasm) => ({ wasm, wasmRelaxed: null as ArrayBuffer | null }));
  };
  const engine: Promise<{ wasm: ArrayBuffer | null; wasmRelaxed: ArrayBuffer | null }> =
    chosen === "wasmRelaxed"
      ? load("wasmRelaxed")
          .then((wasmRelaxed) => ({ wasm: null, wasmRelaxed }))
          .catch(() => plain())
      : plain();

  renderProgress();
  const optional = (p: Promise<ArrayBuffer>) => p.then(gunzipIfNeeded).catch(() => null);
  Promise.all([engine, load("vad").then(gunzipIfNeeded), optional(load("para"))])
    .then(([{ wasm, wasmRelaxed }, vad, para]) => {
      panel.dataset.engineSeconds = ((performance.now() - t0) / 1000).toFixed(1);
      showDownload("Starting the speech engine…");
      const transfer = [...(wasm ? [wasm] : []), vad, ...(wasmRelaxed ? [wasmRelaxed] : []), ...(para ? [para] : [])];
      worker!.postMessage({ type: "init", wasm, wasmRelaxed, vad, para }, transfer);
    })
    .catch((err: Error) => {
      engineFailed = true;
      dlBox.hidden = true;
      setControls();
      setStatus("Could not load the speech engine: " + err.message);
    });
}

/** Download and load the model on first use. */
function ensureModel(): Promise<void> {
  if (modelLoaded) return Promise.resolve();
  if (modelLoading) return modelLoading;
  modelLoading = (async () => {
    const t0 = performance.now();
    try {
      showDownload("Loading the speech model…", 0, null);
      const gz = await loadSpeechAsset(SPEECH_ASSETS.model, location.href, (p) => {
        noteSource("model", p);
        const { loaded, total, origin } = p;
        if (origin === "cache") {
          showDownload("Loading the speech model saved in this browser…", loaded, total);
          return;
        }
        const pct = progressPercent(loaded, total);
        const label = origin === "backup" ? "Downloading the backup copy of the speech model…" : "Downloading the speech model from Autonomi…";
        showDownload(
          label + " " + formatMb(loaded) + (total ? " / " + formatMb(total) : "") + (pct !== null ? " (" + pct + "%)" : ""),
          loaded,
          total,
        );
      });
      showDownload("Loading the speech model…");
      const buf = await gunzipIfNeeded(gz);
      await new Promise<void>((resolve, reject) => {
        modelWaiter = { resolve, reject };
        worker!.postMessage({ type: "model", buf }, [buf]);
      });
      dlBox.hidden = true;
      modelLoaded = true;
      dlBox.dataset.seconds = ((performance.now() - t0) / 1000).toFixed(1);
    } catch (err) {
      modelLoading = null;
      showDownload("Could not download the speech model: " + (err as Error).message);
      throw err;
    }
  })();
  return modelLoading;
}

let modelWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
let stopWaiter: (() => void) | null = null;
let lastPosition = 0;

function onWorker(ev: MessageEvent): void {
  const m = ev.data as WorkerMessage;
  const j = job;
  if (m.type === "ready") {
    engineReady = true;
    dlBox.hidden = true;
    // Keep an error from a bad share link visible once the model has loaded.
    if (!shareLinkError) setStatus("Ready. Record, choose a file, or fetch one from Autonomi.");
    setControls();
  } else if (m.type === "need-plain-wasm") {
    worker?.terminate();
    if (!usePlainWasm) {
      usePlainWasm = true;
      startEngine();
    } else {
      engineFailed = true;
      dlBox.hidden = true;
      setControls();
      setStatus("Could not load the speech engine in this browser.");
    }
  } else if (m.type === "loaded") {
    modelWaiter?.resolve();
    modelWaiter = null;
  } else if (m.type === "events") {
    if (j && (state === "transcribing" || state === "decoding")) {
      for (const e of (m.ev as SpeechEvent[]) ?? []) {
        if (e.type === "commit" || e.type === "replace") j.words.push(...timedWords(e.words ?? []));
      }
      renderCues(groupCues(j.words), true);
    } else {
      transcript.apply(m.ev as SpeechEvent[]);
      render();
    }
  } else if (m.type === "progress") {
    if (typeof m.position === "number") lastPosition = m.position;
    else if (typeof m.done === "number") setStatus(`Transcribing… ${Math.round(100 * m.done)}%`);
  } else if (m.type === "filedone") {
    if (j?.waiter) {
      j.waiter.resolve(m);
      j.waiter = undefined;
    } else {
      // Old whole-file path (not used now).
    }
  } else if (m.type === "file-begun" || m.type === "file-chunk-done" || m.type === "file-cancelled") {
    if (j?.waiter) {
      j.waiter.resolve(m);
      j.waiter = undefined;
    }
  } else if (m.type === "stopped") {
    stopWaiter?.();
    stopWaiter = null;
  } else if (m.type === "error") {
    modelWaiter?.reject(new Error(String(m.text)));
    modelWaiter = null;
    if (j?.waiter) {
      j.waiter.reject(new Error(String(m.text)));
      j.waiter = undefined;
      return;
    }
    setStatus("Error: " + String(m.text));
    setControls();
  }
}

function workerCall(j: Job, message: Record<string, unknown>, transfer: Transferable[] = []): Promise<WorkerMessage> {
  return new Promise((resolve, reject) => {
    j.waiter = { resolve, reject };
    worker!.postMessage(message, transfer);
  });
}

// ---------------------------------------------------------------- microphone

// Microphone at the device's own rate, resampled to 16 kHz in an AudioWorklet, 40 ms pieces.
// From TinyASR's web demo (Apache-2.0). Raw audio first (no echo cancellation / noise suppression /
// gain control, which the model was trained without); if 2 s arrive as silence, reopen with the
// browser's processing on.
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}
process(i){const c=i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);
for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}
let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}
this.t=t-n;this.p=c[n-1];this.q=x[n-1];
if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}
registerProcessor("p",P)`;

async function openMic(raw: boolean, onChunk: (x: Float32Array) => void): Promise<{ stream: MediaStream; ctx: AudioContext }> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("this browser has no microphone access");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
  });
  const ctx = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const node = new AudioWorkletNode(ctx, "p");
  node.port.onmessage = (ev) => onChunk(ev.data as Float32Array);
  ctx.createMediaStreamSource(stream).connect(node);
  if (ctx.state === "suspended") await ctx.resume();
  return { stream, ctx };
}

function closeMic(m: { stream: MediaStream; ctx: AudioContext }): void {
  m.stream.getTracks().forEach((t) => t.stop());
  void m.ctx.close();
}

let recChunks: Float32Array[] = [];

async function startRecording(): Promise<void> {
  if (working()) return;
  starting = true;
  setControls();
  try {
    if (!modelLoaded) setStatus("Downloading the speech model…");
    await ensureModel();
    resetResults();
    transcript.newParagraph();
    render();
    const rec = { stream: null, ctx: null, chunks: [], startedAt: performance.now() } as unknown as Mic;
    recording = rec;
    let peak = 0;
    let heard = 0;
    let raw = true;
    const onChunk = (chunk: Float32Array) => {
      if (recording !== rec) return;
      for (const v of chunk) peak = Math.max(peak, Math.abs(v));
      heard += chunk.length;
      if (heard >= 2 * 16000 && peak < 0.001) {
        if (raw) {
          raw = false;
          heard = 0;
          closeMic(rec);
          openMic(false, onChunk)
            .then((m) => {
              if (recording === rec) Object.assign(rec, m);
              else closeMic(m);
            })
            .catch((err: Error) => setStatus("Microphone: " + err.message));
        } else if (heard < 2 * 16000 + chunk.length) {
          setStatus("No sound from the microphone. It may be muted, or not the input you speak into.");
        }
      }
      rec.chunks.push(chunk.slice());
      worker!.postMessage({ type: "audio", x: chunk }, [chunk.buffer]);
    };
    const mic = await openMic(true, onChunk);
    Object.assign(rec, mic);
    worker!.postMessage({ type: "start", lang: language() });
    setState("transcribing");
    micBtn.disabled = false;
    micBtn.textContent = "■ Stop";
    micBtn.classList.add("is-recording");
    micBtn.setAttribute("aria-pressed", "true");
    setStatus("Listening… speak now. Text appears as you talk.");
  } catch (err) {
    if (recording && !recording.stream) recording = null;
    setState("error");
    setStatus("Microphone: " + (err as Error).message);
  } finally {
    starting = false;
    setControls();
    if (recording) micBtn.disabled = false;
    render();
  }
}

function encodeWav(chunks: Float32Array[]): Blob {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const b = new DataView(new ArrayBuffer(44 + 2 * n));
  const str = (o: number, t: string) => [...t].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  b.setUint32(4, 36 + 2 * n, true);
  str(8, "WAVEfmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, 16000, true);
  b.setUint32(28, 32000, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  str(36, "data");
  b.setUint32(40, 2 * n, true);
  let o = 44;
  for (const c of chunks) for (const v of c) {
    b.setInt16(o, Math.max(-1, Math.min(1, v)) * 32767, true);
    o += 2;
  }
  return new Blob([b], { type: "audio/wav" });
}

function stopRecording(): void {
  const rec = recording;
  if (!rec) return;
  recording = null;
  closeMic(rec);
  recChunks = rec.chunks;
  const seconds = rec.chunks.reduce((n, c) => n + c.length, 0) / 16000;
  setStatus("Finishing…");
  const stopped = new Promise<void>((resolve) => (stopWaiter = resolve));
  worker!.postMessage({ type: "stop" });
  void stopped.then(() => {
    micBtn.textContent = "● Record";
    micBtn.classList.remove("is-recording");
    micBtn.setAttribute("aria-pressed", "false");
    // Build timed cues from the recording's words so it can be played back and exported too.
    const words = collectRecordingWords();
    const j: Job = {
      id: ++jobSeq,
      source: "record",
      name: "recording",
      controller: new AbortController(),
      cancelled: false,
      words,
      cues: [],
      isVideo: false,
      startedAt: rec.startedAt,
      duration: seconds,
    };
    job = j;
    if (recChunks.length) {
      j.mediaUrl = URL.createObjectURL(encodeWav(recChunks));
      j.kind = { container: "WAV", mime: "audio/wav", kind: "audio", chunked: false };
    }
    finishJob(j, `Stopped. Recorded ${seconds.toFixed(1)} s of audio.`);
  });
}

let recordingWords: SpeechWord[] = [];
function collectRecordingWords(): TimedWord[] {
  return timedWords(recordingWords);
}

micBtn.addEventListener("click", () => {
  if (recording) stopRecording();
  else void startRecording();
});

// ---------------------------------------------------------------- jobs: files and Autonomi

function resetResults(): void {
  transcript.clear();
  recordingWords = [];
  cueNodes = [];
  cuesEl.replaceChildren();
  cuesEl.hidden = true;
  hintEl.hidden = true;
  exportsBox.hidden = true;
  mediaBox.hidden = true;
  for (const el of [player, video]) {
    el.pause();
    if (el.src.startsWith("blob:")) URL.revokeObjectURL(el.src);
    el.removeAttribute("src");
    el.hidden = true;
  }
  if (job?.trackUrl) URL.revokeObjectURL(job.trackUrl);
  job = null;
  jobBox.hidden = true;
  delete out.dataset.timings;
}

class Cancelled extends Error {}

function checkCancelled(j: Job): void {
  if (j.cancelled) throw new Cancelled("Cancelled.");
}

let wakeLock: { release: () => Promise<void> } | null = null;
async function keepAwake(on: boolean): Promise<void> {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (on && wl && !wakeLock) {
      wakeLock = await wl.request("screen");
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    // Wake lock refused (e.g. low battery): transcription still runs.
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && job && (state === "transcribing" || state === "decoding")) void keepAwake(true);
});

/** Size limits for holding a whole file in memory. */
function memoryLimitMessage(size: number): string | null {
  const ua = navigator.userAgent;
  const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const oneGbBrowser = phone || /Firefox\//.test(ua) || (/Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua));
  if (oneGbBrowser && size > 1_000_000_000) {
    return `This file is ${formatBytes(size)}. Phones, Firefox and Safari can only hold files up to 1 GB in memory, so it can't be transcribed here. Try a computer with Chrome or Edge.`;
  }
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (phone && mem !== undefined && mem <= 2 && size > 300_000_000) {
    return `This file is ${formatBytes(size)}, which is probably too big for this phone's memory. Try it on a computer.`;
  }
  return null;
}

async function runMediaJob(source: Source, name: string, getBytes: (j: Job) => Promise<Uint8Array>, address?: string): Promise<void> {
  if (!engineReady || working()) return;
  resetResults();
  const j: Job = {
    id: ++jobSeq,
    source,
    name,
    address,
    controller: new AbortController(),
    cancelled: false,
    words: [],
    cues: [],
    isVideo: false,
    startedAt: performance.now(),
  };
  job = j;
  setControls();
  void keepAwake(true);
  try {
    const bytes = await getBytes(j);
    checkCancelled(j);

    // Type detection from the content, not the name.
    const kind = sniffMedia(bytes.subarray(0, 64), name);
    if (!kind) {
      throw new Error(`This doesn't look like an audio or video file${describeUnknown(bytes.subarray(0, 16)) === "not an audio or video file" ? "" : ` (it looks like ${describeUnknown(bytes.subarray(0, 16))})`}. Choose an MP4, M4A, MOV, MP3, WAV, OGG, WebM or FLAC file.`);
    }
    const limit = memoryLimitMessage(bytes.byteLength);
    if (limit) throw new Error(limit);
    j.kind = kind;
    const peek = peekMp4(bytes);
    j.isVideo = peek ? peek.hasVideo : kind.kind === "video";

    setState("decoding");
    showJob("Preparing the speech model…", null);
    if (!modelLoaded) setStatus("Downloading the speech model…");
    await ensureModel();
    checkCancelled(j);

    setStatus(`Decoding ${name}…`);
    showJob(`Decoding ${name}…`, null);
    const tDecode = performance.now();
    await workerCall(j, { type: "file-begin", lang: language(), id: j.id });
    lastPosition = 0;
    let total = peek?.duration ?? 0;
    let firstPiece = true;
    let transcribeMs = 0;
    const result = await decodeInPieces(
      bytes,
      async ({ pcm, start }) => {
        checkCancelled(j);
        if (firstPiece) {
          firstPiece = false;
          j.decodeSeconds = (performance.now() - tDecode) / 1000;
          setState("transcribing");
        }
        const t = performance.now();
        const reply = await workerCall(j, { type: "file-chunk", x: pcm, id: j.id }, [pcm.buffer]);
        if (reply.type === "file-cancelled") throw new Cancelled("Cancelled.");
        transcribeMs += performance.now() - t;
        checkCancelled(j);
        const done = Math.max(lastPosition, start + pcm.length / 16000);
        if (!total || done > total) total = Math.max(total, done);
        updateTranscribeProgress(j, done, total);
      },
      {
        signal: j.controller.signal,
        pieceSeconds: 30,
        onStart: (info) => {
          j.method = info.method;
          if (info.duration) total = info.duration;
          panel.dataset.decode = info.method;
        },
      },
    );
    j.duration = result.duration || total;
    if (firstPiece) j.decodeSeconds = (performance.now() - tDecode) / 1000;
    const end = await workerCall(j, { type: "file-end", id: j.id });
    if (end.type === "file-cancelled") throw new Cancelled("Cancelled.");
    j.transcribeSeconds = transcribeMs / 1000;
    j.decodeSeconds = Math.max(0, (performance.now() - tDecode) / 1000 - j.transcribeSeconds);

    // Playback from the original bytes.
    j.mediaUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: j.isVideo ? "video/mp4" : kind.mime }));
    const speed = j.duration && j.transcribeSeconds ? j.duration / j.transcribeSeconds : 0;
    finishJob(
      j,
      `Done. ${clock(j.duration ?? 0)} of ${j.isVideo ? "video" : "audio"} transcribed in ${formatSeconds(j.transcribeSeconds)}` +
        (speed ? ` (${speed.toFixed(1)}× real time)` : "") +
        ".",
    );
  } catch (err) {
    const cancelled = err instanceof Cancelled || (err as Error)?.name === "AbortError" || j.cancelled;
    worker?.postMessage({ type: "file-cancel", id: j.id });
    jobBox.hidden = true;
    if (cancelled) {
      setState("idle");
      setStatus("Cancelled.");
      if (j.words.length) {
        // Keep what was transcribed before cancelling.
        finishJob(j, "Cancelled. The transcript so far is kept.", true);
      }
    } else {
      setState("error");
      setStatus((err as Error).message || String(err));
    }
  } finally {
    void keepAwake(false);
    setControls();
    render();
  }
}

function formatSeconds(s: number): string {
  if (s < 90) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

function updateTranscribeProgress(j: Job, done: number, total: number): void {
  const elapsed = (performance.now() - j.startedAt) / 1000 - (j.fetchSeconds ?? 0);
  const frac = total > 0 ? Math.min(1, done / total) : null;
  let eta = "";
  if (frac && frac > 0.02 && done > 20) {
    const spent = (performance.now() - j.startedAt) / 1000 - (j.fetchSeconds ?? 0);
    eta = etaText((spent / done) * (total - done));
  }
  showJob(
    `Transcribing… ${clock(done)} of ${clock(total)}${frac !== null ? ` (${Math.round(frac * 100)}%)` : ""}`,
    frac,
    [eta, `elapsed ${clock(elapsed)}`, "runs as fast as this device can, not in real time"].filter(Boolean).join(" · "),
  );
  setStatus(`Transcribing ${j.name}…`);
}

function finishJob(j: Job, message: string, partial = false): void {
  jobBox.hidden = true;
  j.cues = groupCues(j.words);
  renderCues(j.cues, false);
  if (!partial) setState("done");
  setStatus(j.cues.length || currentText() ? message : message + " No speech was recognised.");
  if (j.mediaUrl) {
    mediaBox.hidden = false;
    const el: HTMLMediaElement = j.isVideo ? video : player;
    el.src = j.mediaUrl;
    el.hidden = false;
    if (j.isVideo && j.cues.length) {
      j.trackUrl = URL.createObjectURL(new Blob([toVtt(j.cues)], { type: "text/vtt" }));
      videoTrack.src = j.trackUrl;
      ccLabel.hidden = false;
      setCaptions(ccBox.checked);
    } else {
      ccLabel.hidden = true;
    }
  }
  exportsBox.hidden = !j.cues.length;
  shareBtn.hidden = !j.address;
  hintEl.hidden = !(j.mediaUrl && j.cues.length);
  out.dataset.timings = JSON.stringify({
    fetchSeconds: j.fetchSeconds ?? null,
    decodeSeconds: j.decodeSeconds ?? null,
    transcribeSeconds: j.transcribeSeconds ?? null,
    duration: j.duration ?? null,
    method: j.method ?? null,
    cues: j.cues.length,
  });
  setControls();
  render();
}

function setCaptions(on: boolean): void {
  const tracks = video.textTracks;
  for (let i = 0; i < tracks.length; i++) tracks[i].mode = on ? "showing" : "hidden";
}
ccBox.addEventListener("change", () => setCaptions(ccBox.checked));

/** Draw the timed transcript as clickable cues. */
function renderCues(cues: Cue[], live: boolean): void {
  const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 40;
  cuesEl.hidden = cues.length === 0;
  emptyEl.hidden = cues.length > 0;
  if (cues.length) {
    finalEl.textContent = "";
    pendingEl.textContent = "";
  }
  // Rebuild only changed tail: simplest is to append new cues and refresh the last one.
  const existing = cueNodes.length;
  if (existing > cues.length) {
    cuesEl.replaceChildren();
    cueNodes = [];
  }
  for (let i = Math.max(0, Math.min(cueNodes.length, cues.length) - 1); i < cues.length; i++) {
    const cue = cues[i];
    let node = cueNodes[i];
    if (!node) {
      const el = document.createElement("div");
      el.className = "speech-cue";
      cuesEl.append(el);
      node = { cue, el };
      cueNodes[i] = node;
    }
    node.cue = cue;
    node.el.replaceChildren();
    const time = document.createElement("button");
    time.type = "button";
    time.className = "speech-cue-time";
    time.textContent = clock(cue.start);
    time.dataset.t = String(cue.start);
    time.setAttribute("aria-label", `Play from ${clock(cue.start)}`);
    const text = document.createElement("span");
    text.className = "speech-cue-text";
    for (const w of cue.words) {
      const ws = document.createElement("span");
      ws.className = "speech-word";
      ws.textContent = w.text;
      ws.dataset.t = String(w.start);
      text.append(ws);
      if (!w.join) text.append(" ");
    }
    node.el.append(time, text);
    node.el.dataset.start = String(cue.start);
    node.el.dataset.end = String(cue.end);
  }
  while (cueNodes.length > cues.length) {
    cueNodes.pop()?.el.remove();
  }
  if (live && stick) out.scrollTop = out.scrollHeight;
  copyBtn.disabled = cues.length === 0;
}

cuesEl.addEventListener("click", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>("[data-t], .speech-cue");
  if (!target || !job?.mediaUrl) return;
  const t = target.dataset.t ?? target.dataset.start;
  if (t === undefined) return;
  const el: HTMLMediaElement = j_isVideo() ? video : player;
  el.currentTime = Math.max(0, Number(t) - 0.1);
  void el.play().catch(() => {});
});

function j_isVideo(): boolean {
  return !!job?.isVideo;
}

function activeMedia(): HTMLMediaElement | null {
  if (!job?.mediaUrl) return null;
  return job.isVideo ? video : player;
}

function highlight(): void {
  const el = activeMedia();
  if (!el) return;
  const t = el.currentTime;
  let current: HTMLElement | null = null;
  for (const n of cueNodes) {
    const on = t >= n.cue.start && t < n.cue.end;
    n.el.classList.toggle("is-current", on);
    if (on) current = n.el;
    for (const w of n.el.querySelectorAll<HTMLElement>(".speech-word")) {
      w.classList.remove("is-current");
    }
  }
  if (current) {
    const words = [...current.querySelectorAll<HTMLElement>(".speech-word")];
    let active: HTMLElement | null = null;
    for (const w of words) if (Number(w.dataset.t) <= t + 0.05) active = w;
    active?.classList.add("is-current");
    // Position within the scrolling transcript box (offsetTop is relative to the panel, not the box).
    const top = current.getBoundingClientRect().top - out.getBoundingClientRect().top + out.scrollTop;
    if (top < out.scrollTop || top + current.offsetHeight > out.scrollTop + out.clientHeight) out.scrollTop = Math.max(0, top - out.clientHeight / 3);
  }
}
player.addEventListener("timeupdate", highlight);
video.addEventListener("timeupdate", highlight);

jobCancel.addEventListener("click", () => {
  if (!job) return;
  job.cancelled = true;
  job.controller.abort();
  worker?.postMessage({ type: "file-cancel", id: job.id });
  jobText.textContent = "Cancelling…";
});

// ---------------------------------------------------------------- local files

async function transcribeFile(file: File): Promise<void> {
  selectSource("file");
  await runMediaJob("file", file.name, async (j) => {
    setState("decoding");
    showJob(`Reading ${file.name}…`, null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    j.fetchSeconds = 0;
    return bytes;
  });
}

fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  if (f) void transcribeFile(f);
  fileInput.value = "";
});

let dragDepth = 0;
document.addEventListener("dragenter", (e) => {
  e.preventDefault();
  if (++dragDepth === 1) document.body.classList.add("is-dragging");
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    document.body.classList.remove("is-dragging");
  }
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("is-dragging");
  const f = e.dataTransfer?.files[0];
  if (f) void transcribeFile(f);
});

// ---------------------------------------------------------------- Autonomi

function addressFromInput(): string | null {
  return extractAddress(antAddr.value.trim());
}

async function transcribeAddress(address: string, name: string): Promise<void> {
  await runMediaJob(
    "autonomi",
    name || address.slice(0, 8),
    async (j) => {
      setState("fetching");
      const t0 = performance.now();
      showJob("Connecting to the Autonomi network…", null);
      setStatus("Fetching from Autonomi…");
      try {
        const file = await fetchAutonomiFile(address, {
          signal: j.controller.signal,
          tooLarge: memoryLimitMessage,
          onSize: (size) => showJob(`Found the file (${formatBytes(size)}). Downloading from Autonomi…`, 0),
          onProgress: (p) => {
            if (j.cancelled) return;
            if (p.phase === "connecting") showJob("Connecting to the Autonomi network…", null);
            else if (p.phase === "finding") showJob("Finding the file on Autonomi…", null);
            else {
              const pct = p.fraction !== undefined ? ` (${Math.round(p.fraction * 100)}%)` : "";
              const bytes = p.loaded !== undefined && p.total ? ` ${formatBytes(p.loaded)} of ${formatBytes(p.total)}` : "";
              showJob(`Downloading from Autonomi…${bytes}${pct}`, p.fraction ?? null);
            }
          },
        });
        j.fetchSeconds = (performance.now() - t0) / 1000;
        return file.bytes;
      } catch (err) {
        if (err instanceof SpeechFetchError && err.reason === "cancelled") throw new Cancelled("Cancelled.");
        throw err;
      }
    },
    address,
  );
}

antForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const address = addressFromInput();
  if (!address) {
    setState("error");
    setStatus("That isn't a valid Autonomi address. It should be 64 letters and numbers (0–9, a–f). You can paste a link that contains one.");
    antAddr.focus();
    return;
  }
  antConfirm.hidden = true;
  void transcribeAddress(address, antName.value.trim());
});

renderSpeechSamples($("ant-samples"), SPEECH_SAMPLES, antAddr, antName, (sample) => {
  antConfirm.hidden = true;
  antAddr.scrollLeft = 0;
  if (state === "error" && !job) setState("idle");
  setStatus(`Sample selected: ${sample.label}. Press Fetch and transcribe to download it from Autonomi.`);
});

// Share links: /speech/?addr=<hex>&name=<file> prefill and ask before downloading.
let shareLinkError = false;
function applyShareLink(): void {
  const params = new URLSearchParams(location.search);
  const raw = params.get("addr");
  if (!raw) return;
  selectSource("autonomi");
  const address = extractAddress(raw);
  antAddr.value = raw.trim();
  const name = (params.get("name") ?? "").trim();
  if (name) antName.value = name;
  if (!address) {
    setState("error");
    shareLinkError = true;
    setStatus("The address in this link isn't a valid Autonomi address (64 hex characters).");
    return;
  }
  antAddr.value = address;
  antConfirmText.textContent = `This link points to ${name ? `“${name}”` : "a file"} on Autonomi (${address.slice(0, 8)}…${address.slice(-6)}). Download it into this browser and transcribe it? Nothing is uploaded.`;
  antConfirm.hidden = false;
}
antConfirmGo.addEventListener("click", () => {
  const address = addressFromInput();
  antConfirm.hidden = true;
  if (address) void transcribeAddress(address, antName.value.trim());
});
antConfirmNo.addEventListener("click", () => {
  antConfirm.hidden = true;
});

// ---------------------------------------------------------------- transcript actions

clearBtn.addEventListener("click", () => {
  if (working()) return;
  resetResults();
  setState("idle");
  setStatus(engineReady ? "Cleared." : (statusEl.textContent ?? ""));
  render();
});

copyBtn.dataset.copyLabel = "Copy transcript";
bindCopy(copyBtn, () => currentText());

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

$("dl-srt").addEventListener("click", () => job && download(subtitleName(job.name, "srt"), toSrt(job.cues), "application/x-subrip"));
$("dl-vtt").addEventListener("click", () => job && download(subtitleName(job.name, "vtt"), toVtt(job.cues), "text/vtt"));
$("dl-txt").addEventListener("click", () => job && download(subtitleName(job.name, "txt"), toTxt(job.cues), "text/plain"));
shareBtn.dataset.copyLabel = "Copy share link";
bindCopy(shareBtn, () => {
  if (!job?.address) return "";
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("addr", job.address);
  if (job.name && job.name !== job.address.slice(0, 8)) url.searchParams.set("name", job.name);
  return url.href;
});

// Capture recording words with timestamps from session events.
const originalApply = transcript.apply.bind(transcript);
transcript.apply = (events: readonly SpeechEvent[]) => {
  for (const e of events) {
    if (e.type === "commit") recordingWords.push(...(e.words ?? []));
    else if (e.type === "replace") recordingWords = [...(e.words ?? [])];
  }
  originalApply(events);
};

render();
setControls();
startEngine();
applyShareLink();

// Autonomi addresses of the speech files, shown under "About this demo".
{
  const list = document.getElementById("speech-addresses");
  if (list) {
    const labels: [keyof typeof SPEECH_ASSETS, string][] = [
      ["model", "Speech model"],
      ["vad", "Voice detector"],
      ["para", "Paragraph model"],
      ["wasmRelaxed", "Engine (relaxed SIMD)"],
      ["wasm", "Engine (standard)"],
    ];
    for (const [name, label] of labels) {
      const src = SPEECH_ASSETS[name];
      if (src.kind !== "autonomi") continue;
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      const link = document.createElement("a");
      link.href = "../d/?a=" + src.address + "&n=" + encodeURIComponent(src.fallbackPath.split("/").pop() || "");
      link.textContent = src.address;
      dd.append(link);
      list.append(dt, dd);
    }
  }
}
