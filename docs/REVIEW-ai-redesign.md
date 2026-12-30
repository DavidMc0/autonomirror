# Claude Review Brief — `/ai/` Redesign

**Live page:** https://get.autonomirror.com/ai/  
**Branch:** `feat/ai-page-redesign` (merged to `main`; see PR link in GitHub / `docs/NOTES.md`)

## What Changed & Why

David asked for a review of a Gemini-proposed redesign of `/ai/`, adopting what improves clarity and usability, adapting/rejecting anything inaccurate or over-claimed, and adding further improvements.

### Gemini Decisions Summary

| Change | Decision | Reason |
|--------|----------|--------|
| 880px max-width (down from 1040px) | **Adopt** | Better reading measure on desktop; still fits the 2-column quant panel cleanly. |
| "Private AI models" title + trust strip | **Adapt** | Kept clearer **AI models** H1. Trust strip uses strictly verifiable claims (*No trackers · No accounts · Direct P2P via Autonomi · SHA-256 verified*); dropped *"0 external requests"* and *"Safe GGUF weights"* / *"safe tensor format"*. |
| Compact 1-line speed bar + jump-to-guide + contextual Phone notice | **Adopt** | Brings filters and first card above the fold on mobile while keeping the 1 GB phone/Firefox/Safari browser limit accurate in both the contextual Phone notice and the setup guide. |
| Memory-first filters + **12 GB** tier; Architecture in secondary meta row | **Adapt** | Users filter by VRAM/RAM first; 12 GB catches RTX 3060/4070 for Gemma 4 12B. Matched against `minGpuVramGb` / `minUnifiedRamGb` (mapping 24–32 GB → `{24, 32}`, 48–64 GB → `{48, 64}`) without changing `ai-models.json` schema. |
| Clickable Use-case chips + card capability pills | **Adapt** | Chips: All, Coding, Reasoning, Agents, Vision, Audio, Writing. Normalises `image` → `vision` so Gemma models match Vision. Omitted duplicate Phone chip (already in Your memory). |
| Sort selector (Recommended, Smallest, Largest, Newest) | **Adopt** | Data-driven from `sizeBytes` and `uploadedAt`. |
| Live hardware-fit badges (`✓ Fits …`) | **Adapt** | Distinguishes GPU VRAM vs Unified RAM accurately (e.g. `Fits 12 GB GPU VRAM` for Gemma 4 12B on 12 GB). |
| Segmented Quant Tabs on multi-quant cards | **Adopt** | Keeps multi-quant cards compact; added ArrowLeft/ArrowRight/Home/End keyboard navigation and `role="tabpanel"`. |
| Deduplicate capability pills (`text`, `multimodal`) | **Adopt** | Display-layer only (`displayCapabilities`); raw JSON and search unchanged. |
| Middle-truncated 64-char Autonomi address & SHA-256 | **Adopt** | Full 64-char value preserved in `title`, `aria-label`, and one-click Copy buttons. |
| Two-column quant panel on desktop | **Adopt** | Stacks cleanly below 720px; kept full multi-part (split GGUF) support that Gemini omitted. |
| One-click "Copy verify cmd" + OS selector | **Adapt** | Split Gemini's Unix option into **macOS** (`shasum -a 256 -c -`) and **Linux** (`sha256sum -c -`) plus **Windows PowerShell**, auto-detected from `navigator.userAgent`. |
| Direct HF file blob link (`Verify on HF ↗`) | **Adopt** | Verified HTTP 200 for all 9 quants; derived from `quantSourceUrl` + `filename` with fallback for `/tree/` URLs. |
| Collapsible "Run this file" drawer per quant | **Adopt** | Pre-filled `llama-server`, `ollama`, LM Studio, and PocketPal AI instructions with Copy buttons. |
| Structured `mmproj` notice row on multimodal models | **Adopt** | Derived automatically from `vision`/`image`/`audio` capabilities; strips the repeated prose sentence on render so it isn't shown twice. |
| Gemini prototype shortcuts (hardcoded data, `innerHTML`, dropped Browser guide / `#hash` scroll / theme persistence) | **Reject** | Kept 100% data-driven Vite + TS, safe DOM APIs (`textContent`), `initThemeToggle()`, `scrollToHash()`, and full Browser download guidance. |

### Additional Improvements Beyond Gemini

- **Quick picks row** above the list for instant hardware-based jumps (24–32 GB coding, 12–16 GB all-round, 8 GB laptop, Phone).
- **Upcoming-aware empty state** with inline **Reset filters** and (when hidden upcoming models match, e.g. clicking **MoE** while Qwen4 is uploading) a one-click **Show upcoming models** button.
- **Copy button on the `Welcome.md` test command** inside the setup guide.

## Files Touched

- `ai/index.html` — Hero trust strip, compact speed bar, contextual phone notice, reordered filter bar (12 GB tier, use-case chips, sort, verify OS, secondary arch/upcoming/reset row), quick picks, actionable empty state, updated guides.
- `src/lib/ai-models.ts` — `12` tier + `MEMORY_TIER_LIMITS`, `quantMatchesMemory`, `memoryFitLabel`, `displayCapabilities`, `modelHasUseCase`, `needsMmproj`, `sortFilteredModels`, `truncateHex`, `verifySha256Command`, `detectVerifyOs`, `hfBlobUrl`, `runCommands`. **Zero schema changes to `src/data/ai-models.json`.**
- `src/ai.ts` — Full DOM rendering for the redesigned cards, quant tabs (with keyboard navigation), KV rows, run drawers, use-case chips, sort, verify OS, contextual phone notice, upcoming-aware empty state.
- `src/ai.css` — Styling for all new components, 880px max-width, responsive breakpoints at 720px and 480px.
- `tests/ai-models.test.ts` — Updated redesigned DOM assertions and added 10 new unit + DOM tests (221 total passing).
- `docs/NOTES.md` — Appended `[Grok Bot]` entry.
- `docs/REVIEW-ai-redesign.md` — This brief.

## Things I'm Unsure Of / Would Like Claude to Check

1. **Regex stripping of the repeated `mmproj` prose in `src/ai.ts`:** When `needsMmproj(model)` is true, `src/ai.ts` strips the old *"Image (and audio) input also needs the separate mmproj file..."* sentence from `quant.memoryNote` on render so it doesn't duplicate the new `.ai-mmproj-row`. Should we instead clean those sentences directly out of `src/data/ai-models.json` once Qwen4 finishes uploading, or keep the display-layer strip?
2. **Verify OS selector placement:** Right now `Verify: macOS / Linux / Windows (PowerShell)` sits beside Search and Sort in the filter card. It's convenient (one setting updates every card's `Copy verify cmd` button), but it isn't strictly a *filter*. Worth keeping there or moving into the guide/card?
3. **Accessibility & contrast in both themes:** Please check light-mode and dark-mode contrast on `.ai-badge-fit`, `.ai-badge-moe`, `.ai-phone-notice`, and `.ai-mmproj-row`, plus screen-reader announcements when switching quant tabs or toggling capability pills.
4. **Edge cases:**
   - Multi-part (split) GGUF rendering in the two-column quant panel (unit-tested for logic, not visually tested with a live split model since all 9 current quants are single-file).
   - Quick-pick anchor links when a user has active filters that hide the target card (currently clicking a quick-pick link scrolls only if the card is currently rendered; worth auto-resetting filters on quick-pick click?).
   - `ollama` one-liner in `runCommands()` on Windows PowerShell (`printf` is POSIX/bash; Windows users on PowerShell would need a different one-liner if they paste it into PS).
