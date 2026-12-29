# Autonomirror

Autonomirror turns any public [Autonomi](https://autonomi.com/?ref=download-button-demo) file into a download or streaming button for your site. Visitors who click it get the file **straight from Autonomi nodes, over WebRTC, in their browser**. There's no server in the middle.

- **Download and stream buttons:** [https://get.autonomirror.com/](https://get.autonomirror.com/)
- **AI model directory:** [https://get.autonomirror.com/ai/](https://get.autonomirror.com/ai/)

This is a community project built on [`@withautonomi/ant-browser-sdk`](https://github.com/WithAutonomi/ant-browser-sdk) 0.2.0. It's a static Vite and TypeScript site, suitable for sharing game mods, Linux ISOs, audio, video and other public files.

## How it works

1. **The generator (`/`).** Paste the address of a public file (from `ant file upload --public`) and give it a file name. The page connects to Autonomi, checks that the file exists and reads its verified size. It then gives you:
   - an HTML button (Light, Dark or Minimal link) with inline styles only. Light and Dark read "Download lucky.jpg" with a small "Powered by Autonomi" line and logo underneath; the Minimal link reads "Download lucky.jpg from Autonomi";
   - a Markdown link for READMEs ("Download lucky.jpg from Autonomi");
   - a Discord message with a named link ("Download lucky.jpg");
   - a plain link.

   You can also choose to add the full Autonomi address under the button. For audio and video, the generator makes Download buttons, Stream buttons, or both side by side.
2. **The button** is an ordinary link to the download page. It never loads the SDK on your site, so it works anywhere links do: websites, CMSs, READMEs and forums.
3. **The download page (`/d/`)** connects to the network as soon as it opens. When the visitor clicks Download, it fetches every encrypted chunk directly from the nodes storing them, verifies each chunk and the whole file (BLAKE3), and saves the file. Chromium browsers with a save picker show a save dialog; other browsers use a normal download. The page also shows the address so the visitor can download the file with the [Autonomi app](https://docs.autonomi.com/node/downloads) instead.

All pages follow the system's dark or light setting, and each has a toggle to switch between them.

### Download link format

```
https://<host>/d/?a=<address>&n=<file name>&s=<size in bytes>
```

| Param | Required | Notes |
| --- | --- | --- |
| `a` | yes | 64 lowercase hex characters: a public file's DataMap address. |
| `n` | recommended | File name. The network doesn't store names, so the link carries it. It's sanitised on arrival, and its extension decides whether the page offers a player. |
| `s` | optional | Size shown before connecting. It's replaced by the verified size from the network. |
| `p` | optional | `1` opens the player straight away, for files the page can play. |

The generator also accepts `/?a=…&n=…` to open with the form already filled in.

## Streaming audio and video

For supported files, the download page offers a built-in player alongside the download. The player fetches and verifies only the parts being played, so playback and seeking don't require downloading the whole file. It uses the browser SDK's media source, served to the page through a service worker. Memory use stays small, and the 1 GB limit on in-memory downloads doesn't apply to streaming.

| Media | File types |
| --- | --- |
| Audio | `.mp3`, `.m4a`, `.m4b`, `.aac`, `.wav`, `.flac`, `.ogg`, `.oga`, `.opus` |
| Video | `.mp4`, `.m4v`, `.mov`, `.webm` |

- **Controls:** play and pause, a full-width seek slider, 10-second skips backwards and forwards, and playback speeds from 0.5× to 3×. Video adds full screen, and tapping the picture plays or pauses it. Where the browser supports them, there are also lock-screen controls and media keys.
- **Streaming buttons:** in the generator, choose Download, Stream or Both. A Stream link adds `p=1` to the URL and puts the player first on the page. If the browser doesn't allow automatic playback, the visitor presses Play.
- **Simultaneous download:** visitors can stream a file while downloading it, and a player error doesn't affect the download.

## Publishing your own files

- **In the browser:** switch the generator to **Upload a file**, pick or drop a file of up to 1 GB, check the storage price, then pay from a browser wallet such as MetaMask. Storage is paid in ANT on Arbitrum One, plus a little ETH on Arbitrum for network fees. Once stored, the address and name fill in and the embed code is ready. The browser keeps a list of recent finished uploads, in local storage only.
- **Larger files:** upload them with `ant file upload --public` or the Autonomi app, then paste the resulting address into the generator. The AI models listed on the site were uploaded with the `ant` CLI.

For example, in December 2026 storing the 15.7 GB Muse Glimmer 1.5 30B UD-Q4_K_XL file cost 432.27 ANT plus 0.00024 ETH. Storage prices vary with the network, so check the price before paying.

## AI model directory

[The AI model directory](https://get.autonomirror.com/ai/) is a hand-picked catalogue of open-weights AI models in GGUF format, stored on Autonomi for the lifetime of the network. Downloads are free and don't need an account or a wallet.

- **Choosing a model:** filter by Mixture-of-Experts (MoE) or dense architecture, by memory (Phone, 8 GB, 16 GB, 24–32 GB or 48–64 GB), or search by model, maker, use or quantisation.
- **Memory guidance:** each file lists the GPU VRAM and unified or system RAM it needs, and the phone RAM for models suited to phones. The page includes a memory guide.
- **Licences:** each model links to its official licence, any additional usage policy, and the original model on Hugging Face. Each model is covered by its own licence, separate from the licence for this project's code.
- **Uploads not yet finished:** these are hidden by default. Visitors can tick **Show upcoming models** to see them.

### Downloading and running a model

Each available file offers:

- a ready-made command for the [`ant` CLI](https://docs.autonomi.com/developers/cli/use-the-cli): `ant file download <address> -o <filename>`. The CLI and the Autonomi app are faster than the browser for large files;
- its Autonomi address, to paste into the [Autonomi app](https://autonomi.com);
- a browser download link to `/d/`, which needs nothing installed but is slower and subject to the [browser download limits](#known-limits);
- the SHA-256 to compare with the downloaded file.

The page's **How to download, verify & run** section covers verification and running models in LM Studio, llama.cpp and Ollama. Its phone guide explains how to run models on iPhone or Android with PocketPal AI. Phone browsers can only download files up to 1 GB directly, so the guide tells visitors to download larger models on a computer (with the `ant` CLI, the Autonomi app, or the browser download in Chrome or Edge) and then transfer the file to their phone.

### Maintaining the catalogue

The catalogue is [`src/data/ai-models.json`](src/data/ai-models.json); its fields are defined in [`src/lib/ai-models.ts`](src/lib/ai-models.ts). To publish a file, fill in its Autonomi address, SHA-256, uploader and upload date, then run `npm test`, which checks the catalogue. You can link to a model directly using its id, for example [/ai/#gemma-4-e4b](https://get.autonomirror.com/ai/#gemma-4-e4b). Community members can [suggest another model](https://github.com/DavidMc0/autonomirror/issues/new?template=submit-ai-model.yml) through a GitHub issue.

## Development

Requires Node 22 or newer (the tests fail to start on Node 20.19).

```sh
npm install       # or npm ci, to install the exact versions in package-lock.json
npm run dev       # http://localhost:5173 (localhost counts as a secure context)
npm test          # vitest unit tests in tests/
npm run build     # type-check and build to dist/
npm run preview   # serve dist/
```

The local pages are at `/`, `/d/` and `/ai/`.

```
index.html          generator page         src/generator.ts, src/generator.css
                                           src/upload.ts (browser uploads)
d/index.html        download page          src/download.ts,  src/download.css
                                           src/player.ts (audio and video player)
ai/index.html       AI model directory     src/ai.ts, src/ai.css
src/data/           AI model catalogue (ai-models.json)
src/lib/            address, params, format, snippets, progress, client, media,
                    mp3, wallet, uploads, theme, ai-models and ui helpers
src/styles.css      shared theme (dark and light)
tests/              unit tests
```

To add a media format, add its extension and MIME type to [`src/lib/media.ts`](src/lib/media.ts). See [`SPEC.md`](SPEC.md) for the site specification and [`docs/NOTES.md`](docs/NOTES.md) for the project log. [`docs/GATEWAY-SPEC.md`](docs/GATEWAY-SPEC.md) and [`docs/MVP-SPEC.md`](docs/MVP-SPEC.md) are drafts for features that haven't been built.

### Configuration

Both variables are read at build time.

| Variable | Purpose |
| --- | --- |
| `BASE_PATH` | Sub-path the site is served from, e.g. `/autonomirror/`. Defaults to `/`. |
| `VITE_PUBLIC_ORIGIN` | Origin written into embed snippets, e.g. `https://example.com`. Defaults to whichever origin the generator is opened on. |

## Deploying

The output is static files, so any static host with HTTPS works. HTTPS is required because the SDK needs a secure context.

- **GitHub Pages:** `.github/workflows/deploy.yml` tests, builds and deploys on every push to `main`. It sets `BASE_PATH` and `VITE_PUBLIC_ORIGIN` from the Pages settings. Enable it under *Settings → Pages → Source: GitHub Actions*.
- **Cloudflare Pages or Netlify:** build command `npm run build`, output directory `dist`. Set `VITE_PUBLIC_ORIGIN` to your site's URL.

Make sure `.wasm` files are served as `application/wasm`. All of the hosts above do this by default. The build also writes the media service worker to `dist/d/autonomi-stream-sw.js`; deploy the whole `dist/` folder so that streaming works.

- **Own domain:** the official site is served from `get.autonomirror.com`, so buttons keep working if the page moves host. Set it as the Pages custom domain and the deploy picks it up automatically; see [docs/CUSTOM-DOMAIN.md](docs/CUSTOM-DOMAIN.md). Forks can set their own.

## If Autonomirror disappears

The files don't depend on this project. They're stored on the Autonomi network for the lifetime of the network, with no further fees, and downloads are always free. Each visitor's browser fetches them directly from it. There is no Autonomirror server in between. What depends on this project is the download page the buttons link to. Anyone can bring it back:

1. **Rebuild the page.** Clone this repo (or a fork or archive of it), then with Node 22+ run `npm ci` and `npm run build`. Set `VITE_PUBLIC_ORIGIN` to the URL you'll host it at, and `BASE_PATH` if it's served from a sub-path.
2. **Host `dist/` anywhere** that serves static files over HTTPS (GitHub Pages, Cloudflare Pages, Netlify, your own server). If `get.autonomirror.com` (or whichever domain the buttons use) is pointed at the new host, existing buttons work again without changes.
3. **Licence.** The code is dual-licensed under [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), so you may copy, host, modify and redistribute it, including commercially.
4. **Without any page at all**, a file can be fetched by its address. The address is in every download link (the `a=` part of `…/d/?a=<address>`) and is shown under the button if the publisher chose to include it. Open the [Autonomi app](https://autonomi.com), choose to download by address, and paste it. Or, with the `ant` command-line tool, run `ant file download <address> -o <output-file>` (check `ant file download --help`, as options vary between versions).

Buttons keep working wherever the page is hosted, as long as the domain they point at is renewed and pointed at a copy of the page.

## Known limits

- **Media streaming needs a supported browser and service workers.** MKV, AVI, WMA and AIFF are offered only as downloads. If media streaming isn't available in the visitor's browser, or the browser reports that it can't play the format, the page offers only the download.
- **Video streaming depends on the browser and the connection.** H.264 MP4 plays almost everywhere, but some browsers can't show HEVC, which many phones record. Browser downloads have measured about 2–4 MB/s, so very high-bitrate video, such as 4K, may pause to load.
- **Audio streaming depends on the browser.** Older versions of Safari can't play OGG or Opus, so the page offers only the download there. Some variable-bitrate MP3s don't record their length, so the time and slider can be wrong. The upload form spots these and offers to add the length before payment, without re-encoding.
- **Experimental.** The SDK and protocol are early. The SDK version is pinned, and a network upgrade may require updating it.
- **Large files need Chrome or Edge on a computer.** Those browsers stream downloads of any size straight to disk. Firefox, Safari and phones hold the whole file in memory, so they stop at 1 GB, and phones get a warning above 300 MB. Browser uploads are limited to 1 GB.
- **Uploads need a browser wallet** with ANT and a little ETH on Arbitrum One; there's no card payment yet. Wallet approvals are for the exact amount of each upload. Getting prices can take a minute or two, and a page reload during an upload loses the SDK's retry state (a finished upload is kept). On phones, use a wallet app's built-in browser.
- **Uploads are public and permanent**, and the payment links an upload to the paying wallet on the Arbitrum blockchain.
- **Public files only.** Archives (folder uploads) and private files aren't supported. The file name comes from the link, not the network.
- **Speed** depends on the network and the visitor's connection. The first lookup of a file can take 20–30 seconds.
- **Networks that block UDP** (some corporate or public Wi-Fi) can't make the WebRTC connections this relies on. The page says so when that happens.
- **Privacy.** The nodes serving a file can see the visitor's IP address, as with any peer-to-peer download.

## Credits

Downloads are free and come from the Autonomi network. Powered by [Autonomi](https://autonomi.com/?ref=download-button-demo). Sample files are from [try.autonomi.com](https://try.autonomi.com).

## Licence

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT) at your option, matching the Autonomi browser SDK.
