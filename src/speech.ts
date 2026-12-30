import "./styles.css";
import "./generator.css";
import "./ai.css";
import "./speech.css";
import { $, bindCopy } from "./lib/ui";
import { initThemeToggle } from "./lib/theme";
import { SPEECH_ASSETS, isSpeechLanguage, type SpeechLanguage } from "./lib/speech-config";
import {
  Transcript,
  formatMb,
  gunzipIfNeeded,
  loadSpeechAsset,
  progressPercent,
  speedSummary,
  type SpeechEvent,
} from "./lib/speech";

initThemeToggle();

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
const player = $<HTMLAudioElement>("player");

const transcript = new Transcript();
let worker: Worker | null = null;
let engineReady = false;
let modelLoaded = false;
let modelLoading: Promise<void> | null = null;
let busy = false;
let recording: Mic | null = null;
let starting = false;
let engineFailed = false;

type Mic = { stream: MediaStream; ctx: AudioContext; chunks: Float32Array[]; startedAt: number };

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function render(): void {
  const { final, pending } = transcript.liveParts();
  const empty = !final && !pending;
  emptyEl.hidden = !empty;
  finalEl.textContent = final;
  pendingEl.textContent = pending;
  copyBtn.disabled = !final && !pending;
  clearBtn.disabled = empty || !!recording;
  out.scrollTop = out.scrollHeight;
}

function setControls(): void {
  const canUse = engineReady && !busy;
  micBtn.disabled = !engineReady || busy || starting;
  const loading = (!engineReady && !engineFailed) || starting;
  micBtn.classList.toggle("is-loading", loading);
  micBtn.setAttribute("aria-busy", String(loading));
  micBtn.textContent = recording && !starting ? "■ Stop" : loading ? (engineReady ? "Starting…" : "Loading…") : "● Record";
  fileInput.disabled = !canUse || !!recording;
  fileLabel.classList.toggle("is-disabled", fileInput.disabled);
  fileLabel.setAttribute("aria-disabled", String(fileInput.disabled));
  langSelect.disabled = !!recording || busy;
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

// ---------------------------------------------------------------- engine

function startEngine(): void {
  worker = new Worker(new URL("./speech-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = onWorker;
  worker.onerror = (e) => setStatus("Speech engine error: " + e.message);
  const page = location.href;
  const optional = (p: Promise<ArrayBuffer>) => p.then(gunzipIfNeeded).catch(() => null);
  Promise.all([
    loadSpeechAsset(SPEECH_ASSETS.wasm, page),
    loadSpeechAsset(SPEECH_ASSETS.wasmRelaxed, page).catch(() => null),
    loadSpeechAsset(SPEECH_ASSETS.vad, page).then(gunzipIfNeeded),
    optional(loadSpeechAsset(SPEECH_ASSETS.para, page)),
  ])
    .then(([wasm, wasmRelaxed, vad, para]) => {
      const transfer = [wasm, vad, ...(wasmRelaxed ? [wasmRelaxed] : []), ...(para ? [para] : [])];
      worker!.postMessage({ type: "init", wasm, wasmRelaxed, vad, para }, transfer);
    })
    .catch((err: Error) => {
      engineFailed = true;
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
      showDownload("Downloading the speech model…", 0, null);
      const gz = await loadSpeechAsset(SPEECH_ASSETS.model, location.href, ({ loaded, total }) => {
        const pct = progressPercent(loaded, total);
        showDownload(
          `Downloading the speech model… ${formatMb(loaded)}${total ? " / " + formatMb(total) : ""}${pct !== null ? " (" + pct + "%)" : ""}`,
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

function onWorker(ev: MessageEvent): void {
  const m = ev.data;
  if (m.type === "ready") {
    engineReady = true;
    setStatus("Ready. Press Record and speak, or choose an audio file.");
    setControls();
  } else if (m.type === "loaded") {
    modelWaiter?.resolve();
    modelWaiter = null;
  } else if (m.type === "started") {
    // Recording UI is already up.
  } else if (m.type === "events") {
transcript.apply(m.ev as SpeechEvent[]);
    render();
  } else if (m.type === "progress") {
    setStatus(`Transcribing… ${Math.round(100 * m.done)}%`);
  } else if (m.type === "filedone") {
    busy = false;
    setStatus(`Done. ${speedSummary(m.seconds, m.elapsed)}.`);
    out.dataset.state = "done";
    out.dataset.audioSeconds = String(m.seconds);
    out.dataset.elapsedSeconds = String(m.elapsed);
    setControls();
    render();
  } else if (m.type === "stopped") {
    stopWaiter?.();
    stopWaiter = null;
  } else if (m.type === "error") {
    busy = false;
    modelWaiter?.reject(new Error(m.text));
    modelWaiter = null;
    setStatus("Error: " + m.text);
    setControls();
  }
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

async function startRecording(): Promise<void> {
  starting = true;
  setControls();
  try {
    if (!modelLoaded) setStatus("Downloading the speech model…");
    await ensureModel();
    transcript.newParagraph();
    render();
    player.hidden = true;
    const rec = { stream: null, ctx: null, chunks: [], startedAt: performance.now() } as unknown as Mic;
    // Chunks can arrive as soon as the microphone opens, so mark it as the current recording first.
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
    micBtn.textContent = "■ Stop";
    micBtn.classList.add("is-recording");
    micBtn.setAttribute("aria-pressed", "true");
    setStatus("Listening… speak now. Text appears as you talk.");
  } catch (err) {
    if (recording && !recording.stream) recording = null;
    setStatus("Microphone: " + (err as Error).message);
  } finally {
    starting = false;
    setControls();
    render();
  }
}

function stopRecording(): void {
  const rec = recording;
  if (!rec) return;
  recording = null;
  closeMic(rec);
  const seconds = rec.chunks.reduce((n, c) => n + c.length, 0) / 16000;
  setStatus("Finishing…");
  const stopped = new Promise<void>((resolve) => (stopWaiter = resolve));
  worker!.postMessage({ type: "stop" });
  void stopped.then(() => {
    setStatus(`Stopped. Recorded ${seconds.toFixed(1)} s of audio.`);
    out.dataset.state = "done";
    render();
  });
  micBtn.textContent = "● Record";
  micBtn.classList.remove("is-recording");
  micBtn.setAttribute("aria-pressed", "false");
  setControls();
}

micBtn.addEventListener("click", () => {
  if (recording) stopRecording();
  else void startRecording();
});

// ---------------------------------------------------------------- files

/** Decode any audio file the browser can read, mixed to mono at 16 kHz. */
async function decodeTo16k(file: Blob): Promise<Float32Array> {
  const tmp = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await tmp.decodeAudioData(await file.arrayBuffer());
  } finally {
    void tmp.close();
  }
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0).slice();
}

async function transcribeFile(file: File): Promise<void> {
  if (!engineReady || busy || recording) return;
  busy = true;
  setControls();
  transcript.clear();
  render();
  out.dataset.state = "working";
  try {
    if (!modelLoaded) setStatus("Downloading the speech model…");
    await ensureModel();
    setStatus(`Decoding ${file.name}…`);
    const x = await decodeTo16k(file);
    if (player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(file);
    player.hidden = false;
    setStatus("Transcribing…");
    worker!.postMessage({ type: "file", x, lang: language() }, [x.buffer]);
  } catch (err) {
    busy = false;
    setStatus("Could not read that file: " + (err as Error).message);
    setControls();
  }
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

// ---------------------------------------------------------------- transcript actions

clearBtn.addEventListener("click", () => {
  transcript.clear();
  player.hidden = true;
  delete out.dataset.state;
  setStatus(engineReady ? "Cleared." : statusEl.textContent ?? "");
  render();
});

copyBtn.dataset.copyLabel = "Copy transcript";
bindCopy(copyBtn, () => {
  const { final, pending } = transcript.liveParts();
  return (final + pending).trim();
});

render();
setControls();
startEngine();
