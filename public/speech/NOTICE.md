# Third-party notices for /speech/

The files in `public/speech/tinyasr/` and `public/speech/models/` are unmodified copies from
[TinyASR](https://github.com/dkaraush/tinyasr) (commit `c2e03f2`, `main` on 29 Dec 2026).

| File | What it is | Licence | SHA-256 |
| --- | --- | --- | --- |
| `tinyasr/tinyasr.wasm` | TinyASR WebAssembly build, single-threaded, SIMD128 (885,977 bytes) | Apache-2.0 | `feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7` |
| `tinyasr/tinyasr-relaxed.wasm` | Same build with relaxed SIMD (881,201 bytes) | Apache-2.0 | `02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d` |
| `models/en-ru-uk.tzf.gz` | English / Russian / Ukrainian INT4 model, gzip (33,400,935 bytes) | Apache-2.0 | `5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53` |
| `models/silero_vad.onnx.gz` | Silero voice activity detection model, gzip (1,936,861 bytes) | MIT (Silero VAD) | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` |
| `models/tinypar.tpar.gz` | TinyASR paragraph / line-break model, gzip (714,848 bytes) | Apache-2.0 | `e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c` |
| `tinyasr/LICENSE-tinyasr` | TinyASR's Apache 2.0 licence text | | |

- TinyASR: https://github.com/dkaraush/tinyasr, models at https://huggingface.co/TelegramMessenger/TinyASR. Licensed under the Apache License 2.0 (see `tinyasr/LICENSE-tinyasr`).
- The TinyASR models were trained mainly on YODAS v3 (ESPnet, CC BY 3.0): https://huggingface.co/datasets/espnet/yodas3. See that dataset card for per-source attribution.
- Silero VAD: https://github.com/snakers4/silero-vad, MIT licence, Copyright (c) Silero Team.
- `src/speech-worker.ts` and the microphone AudioWorklet in `src/speech.ts` are adapted from TinyASR's web demo (`web/index.html`), Apache-2.0.

The threaded TinyASR builds (`tinyasr-mt*.wasm`) are not included: they need SharedArrayBuffer, which needs
COOP/COEP headers that GitHub Pages cannot set.
