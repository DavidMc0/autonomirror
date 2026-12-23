import type { MediaSource as AutonomiMediaSource } from "@withautonomi/ant-browser-sdk";
import { connectedClient, describeError } from "./lib/client";
import { formatTime, withStreamType } from "./lib/media";
import type { DownloadParams } from "./lib/params";
import { $, setText } from "./lib/ui";

const SKIP_SECONDS = 10;

export interface AudioPlayer {
  /** Whether the file can be opened now. Doesn't affect audio that is already open. */
  setAvailable(available: boolean): void;
  /** Stop and release the stream. Call before closing the client it reads through. */
  stop(): void;
}

/**
 * Plays the file while it is fetched. The SDK's service worker turns the audio
 * element's range requests into verified reads, so seeking works without
 * downloading the whole file, and memory use stays small.
 */
export function initAudioPlayer(params: DownloadParams, type: string): AudioPlayer {
  const openBtn = $<HTMLButtonElement>("stream-btn");
  const controls = $("player-controls");
  const audio = $<HTMLAudioElement>("player-audio");
  const seek = $<HTMLInputElement>("player-seek");
  const playBtn = $<HTMLButtonElement>("player-play");
  const speed = $<HTMLSelectElement>("player-speed");
  const status = $("player-status");
  const error = $("player-error");

  let source: AutonomiMediaSource | null = null;
  let opening: AbortController | null = null;
  let available = false;
  /** True while the slider is held, so playback doesn't move it. */
  let seeking = false;
  /** Where to pick up after a failure. */
  let resumeAt = 0;
  /** A stream link opens the player by itself, once. */
  let autoOpen = params.stream === true;

  const section = $("player");
  section.hidden = false;
  // Someone following a stream link came for the player, so it goes above the download.
  if (autoOpen) section.parentElement!.querySelector(".panel")!.before(section);

  function render(): void {
    const isOpen = opening !== null || source !== null;
    openBtn.hidden = isOpen;
    openBtn.disabled = !available;
    controls.hidden = !isOpen;
    const ready = audio.readyState >= HTMLMediaElement.HAVE_METADATA && source !== null;
    for (const el of controls.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")) el.disabled = !ready;
    const playing = ready && !audio.paused;
    playBtn.classList.toggle("is-playing", playing);
    playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    setText($("player-duration"), ready ? formatTime(audio.duration) : "–:––");
    if (!ready) setText(status, "Finding the audio on the network. This can take up to 30 seconds…");
    else if (audio.seeking || (playing && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)) setText(status, "Loading…");
    else setText(status, playing || audio.currentTime > 0 ? "" : "Ready. Press play to listen.");
    renderTime();
  }

  function renderTime(): void {
    if (!seeking) {
      seek.max = String(Number.isFinite(audio.duration) ? audio.duration : 0);
      seek.value = String(audio.currentTime);
    }
    const shown = Number(seek.value);
    const text = formatTime(shown);
    setText($("player-time"), text);
    seek.setAttribute("aria-valuetext", `${text} of ${formatTime(audio.duration)}`);
    seek.style.setProperty("--played", `${audio.duration > 0 ? (shown / audio.duration) * 100 : 0}%`);
  }

  async function open(): Promise<void> {
    const client = connectedClient();
    if (!client || opening || source) return;
    const attempt = new AbortController();
    opening = attempt;
    error.hidden = true;
    // Safari only lets an element play later, once the file is found, if it was loaded during the click.
    audio.load();
    render();
    try {
      const opened = await client.createMediaSource(params.address, {
        // The narrow scope keeps the worker off the rest of the site.
        serviceWorkerUrl: new URL("autonomi-stream-sw.js", siteDir()),
        scope: siteDir().pathname,
        primePlayback: true,
        signal: attempt.signal,
      });
      if (attempt.signal.aborted) return opened.close();
      source = opened;
      opening = null;
      audio.src = withStreamType(opened.url, type);
      applySpeed();
      play();
      render();
    } catch (err) {
      if (attempt.signal.aborted) return;
      const info = describeError(err);
      fail("Couldn't open this audio", "This is often temporary, so try again. You can also download the file instead.", info.code, info.message);
    }
  }

  /** Browsers can refuse to start audio by itself, on a stream link or after a long wait; the Play button is then ready to press. */
  function play(): void {
    audio.play().catch(() => render());
  }

  function stop(): void {
    opening?.abort();
    opening = null;
    seeking = false;
    if (source) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      source.close();
      source = null;
    }
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
    render();
  }

  function fail(title: string, text: string, code: string, detail: string): void {
    stop();
    setText($("player-error-title"), title);
    setText($("player-error-text"), text);
    setText($("player-error-code"), code);
    $("player-error-code").title = detail;
    error.hidden = false;
  }

  function seekTo(seconds: number): void {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.min(Math.max(seconds, 0), audio.duration);
    renderTime();
  }
  const skip = (seconds: number) => seekTo(audio.currentTime + seconds);

  function applySpeed(): void {
    // Loading a file resets playbackRate to defaultPlaybackRate.
    audio.defaultPlaybackRate = audio.playbackRate = Number(speed.value);
  }

  openBtn.addEventListener("click", open);
  playBtn.addEventListener("click", () => (audio.paused ? play() : audio.pause()));
  $("player-back").addEventListener("click", () => skip(-SKIP_SECONDS));
  $("player-forward").addEventListener("click", () => skip(SKIP_SECONDS));
  speed.addEventListener("change", applySpeed);

  // Only seek when the slider is let go: every seek is a fetch from the network.
  seek.addEventListener("input", () => {
    seeking = true;
    renderTime();
  });
  seek.addEventListener("change", () => {
    const target = Number(seek.value);
    seeking = false;
    seekTo(target);
  });
  // Dragging back to where it started fires no change event.
  for (const type of ["pointerup", "pointercancel"]) {
    seek.addEventListener(type, () =>
      setTimeout(() => {
        seeking = false;
        renderTime();
      }),
    );
  }

  audio.addEventListener("loadedmetadata", () => {
    if (resumeAt > 0) seekTo(resumeAt);
    resumeAt = 0;
    showOnLockScreen();
  });
  audio.addEventListener("timeupdate", renderTime);
  for (const type of ["loadedmetadata", "durationchange", "play", "playing", "pause", "waiting", "canplay", "seeking", "seeked", "ended"]) {
    audio.addEventListener(type, render);
  }
  audio.addEventListener("error", () => {
    if (!source) return;
    const started = audio.readyState >= HTMLMediaElement.HAVE_METADATA;
    if (started) resumeAt = audio.currentTime;
    const detail = audio.error?.message ?? "";
    if (started) fail("The audio stopped", "Part of it couldn't be fetched. Try again to carry on from the same place.", "STREAM_FAILED", detail);
    else fail("This audio couldn't be played", "Part of it couldn't be fetched, or your browser doesn't support its format. Try again, or download the file instead.", "PLAYBACK_FAILED", detail);
  });

  /** Title and skip buttons on the phone's lock screen, and media keys. */
  function showOnLockScreen(): void {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({ title: params.name, artist: "Autonomi" });
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", play],
      ["pause", () => audio.pause()],
      ["seekbackward", (d) => skip(-(d.seekOffset ?? SKIP_SECONDS))],
      ["seekforward", (d) => skip(d.seekOffset ?? SKIP_SECONDS)],
      ["seekto", (d) => d.seekTime !== undefined && seekTo(d.seekTime)],
    ];
    for (const [action, handler] of actions) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Not every browser supports every action.
      }
    }
  }

  render();
  return {
    setAvailable(next) {
      available = next;
      render();
      if (available && autoOpen) {
        autoOpen = false;
        void open();
      }
    },
    stop,
  };
}

/** The download page's own folder, where the build puts the stream worker. */
function siteDir(): URL {
  return new URL(`${import.meta.env.BASE_URL}d/`, location.origin);
}
