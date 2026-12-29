# Autonomi Download Button — demo spec

A minimal tech demo for the Autonomi community: paste an Autonomi address, get a download button you can embed on any site. Clicking the button opens a download page that fetches the file **directly from Autonomi nodes over WebRTC, in the browser**, with no server in the middle.

Hand this file to Claude Code as the build brief. Target: a static site, buildable in a day.

---

## 1. Scope

**In scope**

- A **generator page**: enter an address (plus a file name), check it exists, preview the button, copy embed code.
- A **download page**: opened by the button; downloads, verifies and saves the file in the browser.
- Embed outputs: an HTML button snippet, a Markdown link for READMEs, and a plain URL.
- A visible "Powered by Autonomi" credit linking to autonomi.com.
- **Uploading from a browser wallet** (shipped): pick a file, see the price, pay in ANT plus ETH gas on Arbitrum One, and the address fills in. Max 1 GB (see section 14). Browser uploads pass `paymentMode: "merkle"` to disable fallback to per-record payments; resumed uploads retain that mode.

**Out of scope (do not build)**

- Card/fiat payments, accounts, databases, analytics (payments beyond the wallet wait for the roadmap in section 15).
- Downloads over 1 GB in browsers without the save picker (Firefox, Safari, phones). They get a clear message pointing to Chrome or Edge on a computer. See section 14.
- Private files / DataMaps, archives (directory uploads).
- Any backend. Everything is static files for now. The server-side uploads (section 14) and payments layer (section 15) are roadmap items, not current work.

---

## 2. Verified facts the build depends on (checked 2026-09-29)

| Fact | Detail |
| --- | --- |
| Package | `@withautonomi/ant-browser-sdk`, version **0.2.0** on npm (0.1.0 at launch). Pin it exactly. The GitHub README sometimes says `@withautonomi/browser-sdk`; that name is **not** on npm. |
| Licence | MIT or Apache-2.0 |
| Module format | ESM only; loads a WASM file and (for uploads only) a worker via `new URL(..., import.meta.url)`. Vite handles this. |
| Mainnet seeds | Bundled: `AutonomiClient.connect()` with **no arguments** connects to mainnet via 7 certificate-pinned WebRTC seeds. No RPC, wallet or config needed for downloads. |
| Size limit | Since 0.1.3, streamed saves (`streamAndSave`) have no size cap. Buffered downloads (`downloadAndSave`) are refused above `maxMemoryBytes`, which defaults to **1,000,000,000 bytes** (`SDK_LIMITS.defaultDownloadMemoryBytes`). Uploads stay capped at 1 GB (`SDK_LIMITS.maxUploadBytes`). |
| File names | **Not stored on the network.** A public address resolves to a DataMap only; the SDK falls back to a generated name. The button URL must carry the file name. |
| Address type | A public file's **DataMap address**: 64 hex characters, as printed by `ant file upload --public`. Archive (directory) addresses won't work. |
| Integrity | `download()` verifies every chunk and the whole file (BLAKE3) before returning. |
| Save flow | `client.downloadAndSave(address, { suggestedName })` opens `showSaveFilePicker()` first **if called directly in a click handler**, then downloads and writes. Browsers without the picker fall back to an `<a download>` save. The whole file is held in memory. `client.streamAndSave(address, { suggestedName })` (0.1.3) opens the picker the same way, then streams to disk with bounded memory; it fails without the picker (Firefox, Safari, Android). |
| Metadata | `client.openFile(address)` returns a reader with `.size` (from the verified DataMap) without downloading the file; call `.close()` after. |
| Progress | `onProgress` events carry `phase`, `message`, and optionally `completed` / `total` / `unit` (`bytes`, `records`). |
| Requirements | Secure context (HTTPS or localhost), WebAssembly, `RTCPeerConnection`. Networks that block UDP will fail to connect. |

Source: [ant-browser-sdk](https://github.com/WithAutonomi/ant-browser-sdk) at commit `8cbf5a7`, and the published 0.1.0 tarball.

---

## 3. Architecture

```
Publisher's site                     Demo site (static, HTTPS)                 Autonomi
┌──────────────┐   click   ┌───────────────────────────────┐  WebRTC  ┌────────────────┐
│ <a> button   │ ────────► │ /d/?a=<addr>&n=<name>&s=<size>│ ◄──────► │ storage nodes  │
└──────────────┘  new tab  │ download page + SDK (WASM)    │  chunks  └────────────────┘
                           └───────────────────────────────┘
                           ┌───────────────────────────────┐
                           │ /  generator page             │ (also uses SDK to check address)
                           └───────────────────────────────┘
```

- Vite + TypeScript, **no framework**. Two HTML entry points (multi-page build).
- Host on any static host with HTTPS: GitHub Pages, Cloudflare Pages or Netlify.
- The button is a plain link that opens the download page. It never loads the SDK on the host site. That keeps the embed tiny, works in READMEs and forums, and avoids cross-origin iframe limits on the save picker.

---

## 4. The download URL

```
https://<demo-host>/d/?a=<address>&n=<file name>&s=<size in bytes>
```

| Param | Required | Notes |
| --- | --- | --- |
| `a` | yes | 64 lowercase hex characters |
| `n` | recommended | File name for saving and display; URL-encoded. Default `autonomi-<first 8 hex>.bin` |
| `s` | optional | Size in bytes, for display before connecting. The page replaces it with the verified size from the DataMap. |
| `p` | optional | `1` marks a stream link: the player goes above the Download button and opens by itself. Ignored if the page can't play the file. |

Validate everything read from the URL: `a` must match `^[0-9a-f]{64}$`. Sanitise `n` (strip `/ \ : * ? " < > |` and control characters, cap at 200 chars). Insert text with `textContent` only, never `innerHTML`.

---

## 5. Generator page (`/`)

**Layout, top to bottom:**

1. Title "Autonomi Download Button" and one line: "Turn any public Autonomi file into a download button for your site. Downloads come straight from the network, not from a server."
2. Form:
   - **Address**: text input. Accept pasted text with spaces, `0x`, or a link, and extract the first 64-hex run. Show a live counter ("64 of 64").
   - **File name**: text input, required, placeholder `my-mod-v1.2.zip`, with the hint "The network doesn't store names, so the button carries it."
   - **Check address** button.
3. Check result:
   - Connect (reuse one client for the page), call `openFile(address)`, read `.size`, then `close()`.
   - Success: "Found · 312.4 MB · verified DataMap". Store the size.
   - Over 1 GB: still "Found", with embed code, plus a note: files over 1 GB download in Chrome or Edge on a computer; other browsers will suggest one of those or the [Autonomi App](https://docs.autonomi.com/node/downloads).
   - Not found or failed: show the SDK error code and message, and suggest checking it's a **public file** address, not an archive.
   - While connecting: "Connecting to Autonomi…" The first connect can take several seconds.
4. **Style** radio: Light / Dark / Minimal (text link). Live preview of the button beneath, rendered from the exact snippet that will be copied.
5. **Embed code** (shown once the check passes; allow "Generate anyway" if the check fails, with a warning):
   - HTML snippet (textarea + Copy button)
   - Markdown for READMEs (textarea + Copy button)
   - Direct link (input + Copy + Open)
6. Footer: "Demo · Downloads are free and come from the Autonomi network · Powered by [Autonomi](https://autonomi.com/?ref=download-button-demo)".

Optional nicety: fill the form from query params (`/?a=…&n=…`) so people can share a pre-filled generator.

---

## 6. Embed outputs

All snippets use **inline styles only** (no external CSS, no script), so they paste into most CMSs.

**HTML — Light:**

```html
<a href="https://<demo-host>/d/?a=<addr>&n=<name>&s=<size>" target="_blank" rel="noopener"
   style="display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:8px;
          background:#ffffff;color:#0b1f33;border:1px solid #c9d6e2;font:600 15px/1.2 system-ui,sans-serif;
          text-decoration:none">
  <span aria-hidden="true">⬇</span>
  <span style="display:inline-flex;flex-direction:column;gap:4px">
    <span>Download my-mod-v1.2.zip <span style="font-weight:400;opacity:.7">· 312 MB</span></span>
    <span style="font-size:11px">[Autonomi logo] <span style="opacity:.6">Powered by Autonomi</span></span>
  </span>
</a>
```

- The first line reads "Download <file name>", shortened in the middle past 40 characters. The second line is a small, dimmed "Powered by Autonomi" credit with the Autonomi logo as an inline SVG, so the file name stays the most prominent text.
- **Dark** uses the same markup with a dark background and light text.
- **Minimal** is a plain underlined link with no room for a second line, so the credit goes in the label: `Download my-mod-v1.2.zip from Autonomi (312 MB)`.
- Add `title="Free to download. Served by the Autonomi network, not this site. Autonomi address: <address>"` to each variant. A link has no `alt` text, so `title` carries the full address, though it can't be copied and phones don't show it.
- Optional, off by default: a line under the button showing the **full** address, for publishers who want it readable and copyable on their own page if the download page ever moves. Never shorten it there: a shortened address can't be used.
- Omit the size span if the size is unknown.
- Pick the final colours from Autonomi's public branding. Check that their brand guidelines allow the logo in the credit line.

**Markdown:**

```markdown
[⬇ Download my-mod-v1.2.zip from Autonomi (312 MB)](https://<demo-host>/d/?a=<addr>&n=<name>&s=<size>)
```

**Discord:** a one-line message with a bold named link, because Discord shows no HTML and only bots and webhooks can post real buttons:

```markdown
**[⬇ Download my-mod-v1.2.zip (312 MB)](https://<demo-host>/d/?a=<addr>&n=<name>&s=<size>)**
```

Square brackets in a file name become round ones, as they would end the link text.

**Wording rules:** "free" only ever describes the download ("Free to download"). Don't say "free mirror", "forever", or "can't be taken down".

---

## 7. Download page (`/d/`)

**On load:**

1. Parse and validate the params (section 4). Invalid address → error state with a link back to the generator.
2. Render the file card: name, size (from `s` if present), and the line "This file will be fetched directly from Autonomi nodes by your browser."
3. Run a capability check with `getBrowserCapabilities()`. If `operations.download` isn't available, show which features are missing.
4. **Start connecting immediately** (`AutonomiClient.connect()`). Keep the Download button disabled with the label "Connecting…" until the connection is ready.
5. Once connected, call `openFile()` to fetch the verified size, update the card, and close the reader. Size over 1 GB in a browser that can't stream to disk (`getBrowserCapabilities().operations.streamAndSave`) → blocked state. Without streaming, on a phone (`navigator.deviceMemory <= 4` or a mobile user agent) with a file over 300 MB, show a memory warning without blocking.

**Why connect first:** `downloadAndSave()` must be the first `await` in the click handler, so the browser still counts it as a user action and opens the save dialog. If the handler awaits `connect()` first, the picker is lost and the save silently falls back to the anchor download.

**Click handler (sketch).** Where `streamAndSave` is available (desktop Chromium), the handler calls `client.streamAndSave()` instead, for every size; its progress arrives as `saving` events in bytes. Elsewhere:

```ts
button.addEventListener("click", async () => {
  if (!client) return;
  const controller = new AbortController();
  setState("downloading");
  try {
    const { download, save } = await client.downloadAndSave(address, {
      suggestedName: fileName,
      signal: controller.signal,
      onProgress: (e) => renderProgress(e),
    });
    setState("done", { hash: download.hash, method: save.method, bytes: download.bytes.byteLength });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return setState("ready"); // picker cancelled
    setState("error", err); // AutonomiError: show err.code + err.message
  }
});
```

Expose `controller.abort()` as a Cancel button while downloading.

**States:**

| State | UI |
| --- | --- |
| `connecting` | Spinner, "Connecting to the Autonomi network…" |
| `ready` | Enabled "Download" button |
| `downloading` | Progress bar + text. Use `completed/total` when `unit === "records"` ("Fetched 142 of 310 chunks") or `bytes`; otherwise show `message` in an indeterminate bar. Cancel button. |
| `done` | "Saved and verified. Every chunk was checked against its Autonomi address." Show the BLAKE3 hash (copyable) and a "Download again" button. |
| `blocked` | Over 1 GB in a browser that can't stream to disk, or a missing browser capability; explain which. |
| `error` | Friendly message, the SDK `code` in small text, and Retry (reconnect if needed). If the connection failed, add: "Some networks block the connections this uses. Try another network or use the publisher's other mirrors." |

**Other content on the page:**

- An "Or download it with the Autonomi app" section under the download controls: what the address is, the full address with a copy button, a link to the [Autonomi App](https://docs.autonomi.com/node/downloads), the steps (*Files*, *Download*, paste the address), and a note that the app also runs nodes but you don't need to run one. Link to that docs page, not `autonomi.com/node`, which is about starting a node and calls its download the Node Launchpad.
- A short "How this works" box: files on Autonomi are split into encrypted chunks spread across nodes. Your browser finds the nodes holding this file, fetches the chunks directly, verifies them and reassembles the file. No server sends you the file, and downloading is free.
- A privacy line: "The nodes serving the file can see your IP address, like any peer-to-peer download."
- Links: "Make your own button" (generator), "Powered by Autonomi" (`https://autonomi.com/?ref=download-button-demo`).
- Optional flourish: a live count of nodes connected, taken from progress messages, to echo try.autonomi.com's node view.

Close the client on `pagehide`.

**Audio and video player:**

- Audio formats: `.mp3`, `.m4a`, `.m4b`, `.aac`, `.wav`, `.flac`, `.ogg`, `.oga` and `.opus`, listed in `src/lib/media.ts`. WMA and AIFF are left out because most browsers can't play them. If the visitor's browser can't play a format (`canPlayType()`), the page doesn't offer the player, and a stream link says so and offers the download.
- Video formats: `.mp4`, `.m4v`, `.mov` and `.webm`. MKV and AVI are left out because browsers play them patchily or not at all. `.mov` is served as `video/mp4`, because Chrome refuses it under its own type.
- Video uses the same controls under a video frame, plus Fullscreen, which switches to the browser's own controls. Tapping the picture plays or pauses.
- The file name doesn't say which codec a video uses. If the browser can decode only the sound (typically HEVC from phones), the page says so and suggests another browser or downloading.
- When the file name has one of those extensions and `getBrowserCapabilities().operations.media` is available, show "Stream in audio player" or "Stream in video player" under the Download button. It opens a player with a full-width slider, back and forward 10 seconds, and speeds from 0.5× to 3×. Phones also get lock-screen controls where the browser supports them.
- It uses `client.createMediaSource()`, which reads only the parts being played, so memory stays small and the 1 GB limit doesn't apply. Dragging the slider seeks only on release, because each seek is a network fetch.
- The SDK's service worker is served as `/d/autonomi-stream-sw.js` with scope `/d/`. The plugin in `vite.config.ts` copies it from the SDK package, so it always matches the installed version.
- The network stores no content type, so the page sets it from the file extension (`src/lib/media.ts`). To add another format, add its extension there.
- When the file name typed in the generator has one of those extensions, step 2 offers Download, Stream or Both. Download is the default. "Both" adds a short Stream button beside the usual one, in every style and in Markdown, plus a direct stream link. A toggle inside one button was considered, but snippets can't contain scripts.
- A stream link can't always start sound by itself, because browsers may want a press on the page first. The player then loads and waits on Play.
- A variable-bitrate MP3 with no Xing, Info or VBRI header has no stored length, so browsers guess it and seeking is off. The upload form checks the chosen file (`src/lib/mp3.ts`) before getting prices, because uploads are permanent, and offers to fix it or upload it as it is. The fix adds a Xing header (frame count, byte count and seek table) in front of the audio, which is copied unchanged. A file too irregular to measure gets the FFmpeg command instead. Existing files aren't corrected, as that would mean fetching the whole file.
- One status line sits above both the player and the Download button. It moves from connecting, to finding the file, to getting it ready, to ready or playing. While the file loads or buffers, a ring turns around Play. Play can be pressed early, and it then starts when it's ready.
- On a stream link, Play is the only bold button and Download is secondary. The player's layout is there from the start, so nothing jumps.
- If the page can't connect or find the file, only the page's error shows, and "Try again" reopens the player.
- Streaming is separate from the download states: a visitor can listen while downloading, and a stream error doesn't affect the download.

---

## 8. Project layout

```
autonomi-download-button/
├─ package.json            # vite, typescript, @withautonomi/ant-browser-sdk (exact 0.2.0)
├─ vite.config.ts          # multi-page: index.html + d/index.html
├─ index.html              # generator
├─ d/index.html            # download page
├─ src/
│  ├─ generator.ts
│  ├─ download.ts
│  ├─ lib/address.ts       # extract + validate 64-hex, shorten for display
│  ├─ lib/params.ts        # parse/sanitise URL params, build download URLs
│  ├─ lib/format.ts        # bytes → "312.4 MB"
│  ├─ lib/snippets.ts      # HTML / Markdown / link generators (pure functions)
│  ├─ lib/client.ts        # single shared connect() promise + error helpers
│  └─ styles.css
├─ tests/                  # vitest unit tests for lib/*
└─ README.md
```

**vite.config.ts:**

```ts
import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        download: resolve(__dirname, "d/index.html"),
      },
    },
  },
  // If the WASM 404s in dev, add: optimizeDeps: { exclude: ["@withautonomi/ant-browser-sdk"] }
});
```

If the demo is deployed under a sub-path (for example GitHub Pages at `/<repo>/`), set `base` and build URLs from `import.meta.env.BASE_URL`.

---

## 9. Build order for Claude Code

1. Scaffold Vite + TS, install the SDK at exactly `0.1.0`, and get a bare page that calls `AutonomiClient.connect()` and logs `client.connection`. **Stop here if connecting fails.** Nothing else matters until this works in a real browser.
2. Download page with a hard-coded test address: connect, `openFile` size, `downloadAndSave`, progress, done/error states.
3. URL params and validation for the download page.
4. `lib/*` helpers with unit tests.
5. Generator page: form, check, style picker, preview, snippets, copy buttons.
6. Styling, copy, footer credits, mobile layout.
7. Deploy to a static host with HTTPS; test end to end from a separate test page that embeds each snippet.

---

## 10. Testing and acceptance

**Test data:** use the sample addresses listed on [try.autonomi.com](https://try.autonomi.com) ("Try one of these"), plus one file you've uploaded yourself with `ant file upload --public`. Keep one small file (under 5 MB) and one large one (200–900 MB).

**Unit tests (vitest):** address extraction (spaces, `0x`, embedded in a URL, upper case, wrong lengths); name sanitising; URL building round-trips; byte formatting; snippet output snapshots.

**Manual matrix:** Chrome, Edge, Firefox and Safari on desktop; Chrome on Android; Safari on iOS. Check the save dialog appears on Chromium, the fallback download works elsewhere, and the saved file's hash matches the original.

**Acceptance criteria:**

- [ ] Pasting an address and name produces a working HTML snippet, Markdown and link in under 30 seconds.
- [ ] A snippet pasted into a blank HTML page on another origin opens the download page in a new tab.
- [ ] The download page downloads and saves the small test file in Chrome, Firefox and Safari, and the saved file is byte-identical to the original.
- [ ] Cancelling the save dialog returns to `ready` without an error.
- [ ] A file over 1 GB downloads in Chrome/Edge desktop with bounded memory, and is refused with a clear message in other browsers.
- [ ] A malformed or unknown address shows a friendly error, not a stack trace.
- [ ] With UDP blocked (or offline), the page shows the "some networks block this" message.
- [ ] No request other than static assets goes to the demo host during a download (check the browser's Network tab).
- [ ] Every page credits Autonomi with a link to autonomi.com.

---

## 11. Known limits to state in the README

- Experimental SDK and protocol: pin the version; a network upgrade may require updating it.
- Chrome and Edge on a computer stream files of any size to disk. Other browsers hold the whole file in memory and stop at 1 GB (see section 14).
- Public files only; the file name comes from the link, not the network.
- Download speed depends on the network and the visitor's connection.

## 12. Stretch goals (only after the acceptance criteria pass)

- A self-contained script button that downloads on the publisher's own page. See section 13.
- An SVG badge for READMEs.
- ~~Streamed saving on Chromium~~ (done with SDK 0.1.3's `streamAndSave`, 2026-10-27).
- A "copy SHA-256" line computed after download, for sites that publish SHA-256 checksums.

---

## 13. Possible future addition: self-contained script button

**Status:** not built. It was proposed after the demo went live (2026-09-29) and is recorded here for a later decision.

### The problem it solves

Every link button depends on the demo site. The button is a plain link to `https://<demo-host>/d/?…`, and that page serves the download code (HTML, JS and the ~5 MB WASM engine). The file itself lives on Autonomi, but visitors can't reach it through the button if the demo host is unavailable. That can happen if:

- the host is down, or the site is moved, renamed or taken offline;
- a free host's bandwidth limit is reached (each download-page visit loads about 2 MB);
- the demo host's domain changes.

A custom domain reduces this risk but doesn't remove it: someone still has to keep the page hosted.

### The idea

A web component that the publisher adds to their own page. It downloads, verifies and saves the file right there, without sending the visitor to the demo site.

```html
<script type="module" src="https://<wherever>/autonomi-button.js"></script>
<autonomi-download address="<64 hex>" name="my-mod-v1.2.zip" size="312400000" theme="light">
  <!-- Fallback when scripts are blocked: the ordinary link button from section 6. -->
  <a href="https://<demo-host>/d/?a=…&n=…">Download from Autonomi</a>
</autonomi-download>
```

### Why it may make sense

- **No dependency on the demo host.** If the publisher self-hosts the script, buttons keep working even if the demo site disappears. The only remaining dependency is the Autonomi network.
- **Visitors stay on the publisher's page.** There's no extra tab or unfamiliar domain, which feels more trustworthy.
- **Better privacy.** Nothing touches a third-party site. Visitors who don't click load nothing and connect to no nodes (see the lazy loading below).
- **No hosting cost for the demo** as buttons spread, because each publisher serves their own copy.
- **It matches the "no server in the middle" pitch more literally.**

### Delivery options (offer both)

| Option | How | Trade-off |
| --- | --- | --- |
| Self-hosted | A single `autonomi-button.js` with the WASM included, downloadable from the generator. The publisher uploads it next to their files. | Fully independent. The publisher must replace the file when Autonomi's seeds or protocol change. |
| npm CDN | Publish as an npm package and load a pinned version from jsDelivr (or unpkg). | Durable, and versions never change once published. Updates reach publishers only when they move to a newer version. |

### SDK support (checked against `@withautonomi/ant-browser-sdk` 0.1.0)

- **The engine can be passed in directly.** `ClientOptions.wasm` accepts a `WasmSource`, so the WASM can be bundled into one file instead of loaded from a path next to the script.
- **The save dialog can open before anything loads.** The component calls `showSaveFilePicker()` as the first action in its click handler, then loads the SDK, connects, and calls `downloadAndSave(address, { fileHandle })`. `SaveOptions.fileHandle` lets the SDK write to the location already chosen. Without the picker (Firefox and Safari), it falls back to an ordinary `<a download>` save.
- **Only downloads are needed.** The upload worker isn't used, so it can be left out of the bundle.

### Lazy loading

The engine (about 2 MB compressed) loads only when someone clicks. Optionally, loading and connecting can start on hover or focus to save a few seconds. There are no WebRTC connections for visitors who don't show intent.

### Limits (document these in the generator)

- **Scripts must be allowed.** GitHub READMEs, forums and most hosted CMSs strip them, so the link button stays the universal option. This is an "advanced" choice for people who run their own sites.
- **Strict security policies may block it.** A Content Security Policy that doesn't allow `'wasm-unsafe-eval'` blocks the engine, and some policies restrict WebRTC. The component should detect the failure and reveal the fallback link.
- **Not inside iframes.** Cross-origin iframes block the save dialog, and an iframe embed would still depend on the demo host, so iframes aren't used.
- **The same limits as the download page apply:** HTTPS, 1 GB maximum outside desktop Chromium (which streams to disk), and networks that block UDP won't work.
- **Truly host-free isn't possible.** The engine code must be served from somewhere, because a browser can't load code from Autonomi without already running it.

### Generator changes

- Add an "Advanced: script button" tab next to the HTML, Markdown and link outputs.
- The tab gives the two-line snippet, including the fallback link.
- It offers a download of `autonomi-button.js`, and the CDN URL once the package is published.
- It explains when to use this instead of the link button.

### Acceptance criteria

- [ ] On a plain HTTPS page on another origin, the component downloads and saves the small test file, and the saved file is byte-identical to the original. Test in Chrome, Firefox and Safari.
- [ ] Before anyone clicks, the page loads no WASM and opens no WebRTC connections (check the Network tab).
- [ ] With scripts disabled, or with a CSP that blocks WebAssembly, the fallback link is shown and works.
- [ ] With the self-hosted file, a download completes with the demo host blocked entirely.

**Rough effort:** about half a day on top of the existing `src/lib/*` helpers, plus npm publishing if the CDN option is wanted.

---

## 14. Size limits (updated 2026-10-27)

- **Downloads:** SDK 0.1.3 (2026-10-27) adds `streamAndSave()` with no size cap. The download page uses it whenever the browser has the save picker (desktop Chrome and Edge), for every size. Other browsers use the buffered `downloadAndSave()` and stop at 1 GB with a message suggesting Chrome or Edge on a computer, or the [Autonomi App](https://docs.autonomi.com/node/downloads) (the `ant-ui` desktop app for Windows, Mac and Linux, which downloads files by address). It's easier for most people than the ant command-line tool. A 64 MB sample was saved byte-identical through both paths in headless Edge; On 2026-10-27 a 20 GiB file streamed in headless Edge at a steady 2.16 MB/s with flat memory (about 800 MB peak for the whole browser) for the first 3.0 GB; the run was stopped on purpose, so a full >4 GiB download with an md5 check is still to do. Parallel streams on one client didn't help (see `docs/NOTES.md`). Firefox, Safari and Android remain untested.
- **Uploads, three paths:**

| Path | Cap |
| --- | --- |
| Browser wallet upload in the generator | **1 GB**: `MAX_BROWSER_FILE_BYTES` in [ant-core](https://github.com/WithAutonomi/ant-client/blob/main/ant-core/src/browser.rs) |
| Autonomi app or `ant file upload --public`, then paste the address | Expected none (untested) |
| Server-side upload once the payments layer exists | Expected none; paid in batches above about 1 GiB (untested) |

- Test plan and results are in `docs/NOTES.md`.

## 15. Roadmap

These are future plans, not current scope. Don't build them until David asks.

1. **Validate demand:** 5–10 real publishers (game mods, Linux ISOs) try the button before more payment work.
2. **Shared payments layer:** quote, wallet and possibly card payment, upload tracking and resume, receipts. It will be extracted from `src/lib/wallet.ts` and `src/lib/uploads.ts` into a reusable package. Draft design for card-paid uploads (gateway, checks, pointers, blocklist): [`docs/GATEWAY-SPEC.md`](docs/GATEWAY-SPEC.md).
3. **Later front ends** on the same layer: photo albums, AutoVid (YouTube backup).
4. **Large downloads outside Chromium:** a small standalone downloader (paste any Autonomi file address), or point people to the Autonomi App for files over 1 GB when they can't switch browsers.

## 16. Open questions

- ~~When will the browser SDK ship large downloads?~~ (resolved 2026-10-27: SDK 0.1.3, Chromium desktop only.) How should Firefox and Safari get files over 1 GB? See roadmap item 4.
- What are the Autonomi app's upload limits?
- Who pays: the publisher up front, or a sponsor? Is a card on-ramp needed?
- Do publishers expect a SHA-256 or GPG check line (section 12)?
- Is the self-contained script button (section 13) wanted?
- Public uploads are permanent and the payment links the file to the paying wallet. What should we tell publishers?
