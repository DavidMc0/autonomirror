import "./styles.css";
import "./generator.css";
import "./ai.css";
import catalogue from "./data/ai-models.json";
import {
  antDownloadCommand,
  antDownloadCommands,
  browserDownloadUrl,
  detectVerifyOs,
  displayCapabilities,
  filterModels,
  hasPendingQuant,
  hfBlobUrl,
  isAvailable,
  isPhoneCapable,
  MEMORY_TIERS,
  memoryFitLabel,
  needsMmproj,
  quantFiles,
  runCommands,
  truncateHex,
  USE_CASES,
  validateCatalogue,
  verifySha256Command,
  type AiModel,
  type Architecture,
  type FilteredModel,
  type Filters,
  type MemoryFilter,
  type MemoryTier,
  type ModelPart,
  type ModelQuant,
  type SortOrder,
  type UseCase,
  type UseCaseFilter,
  type VerifyOs,
} from "./lib/ai-models";
import { formatBytes, formatExactBytes } from "./lib/format";
import { $, bindCopy } from "./lib/ui";
import { initThemeToggle } from "./lib/theme";

initThemeToggle();

const models = catalogue as AiModel[];
const problems = validateCatalogue(catalogue);
if (problems.length) console.warn("ai-models.json has problems:", problems);

const filters: Filters = {
  architecture: "all",
  memoryTier: "all",
  useCase: "all",
  search: "",
  showPending: false,
  sort: "recommended",
};

let verifyOs: VerifyOs = detectVerifyOs();
const activeQuant: Record<string, number> = {};

// Upcoming = models with at least one quant not yet on Autonomi. The toggle only exists while there are some.
const pendingModels = models.filter(hasPendingQuant).length;
const pendingToggle = $<HTMLInputElement>("show-pending");
$("pending-toggle-wrap").hidden = pendingModels === 0;
$("show-pending-label").textContent = `Show upcoming models (${pendingModels})`;

const verifyOsSelect = $<HTMLSelectElement>("verify-os");
verifyOsSelect.value = verifyOs;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(text: string, kind = ""): HTMLSpanElement {
  return el("span", `ai-badge${kind ? ` ai-badge-${kind}` : ""}`, text);
}

function externalLink(href: string, text: string, className?: string): HTMLAnchorElement {
  const a = el("a", className, text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}

/** Licence badge: "Apache 2.0" links to the licence text; "+ usage policy" links to the policy. */
function licenseBadge(model: AiModel): HTMLSpanElement {
  const b = badge("");
  const suffix = " + usage policy";
  if (model.usagePolicyUrl && model.license.endsWith(suffix)) {
    b.append(
      externalLink(model.licenseUrl, model.license.slice(0, -suffix.length), "ai-license-link"),
      " + ",
      externalLink(model.usagePolicyUrl, "usage policy", "ai-license-link"),
    );
  } else {
    b.append(externalLink(model.licenseUrl, model.license, "ai-license-link"));
  }
  return b;
}

function copyButton(label: string, getText: () => string, primary = false, extraClass = ""): HTMLButtonElement {
  const classes = extraClass
    ? extraClass
    : `btn btn-sm${primary ? " btn-primary" : ""}`;
  const button = el("button", classes, label);
  button.type = "button";
  button.dataset.copyLabel = label;
  bindCopy(button, getText);
  return button;
}

const PENDING_HINT = "Upload pending: this file isn't on Autonomi yet.";

function disabledButton(label: string, primary = false): HTMLButtonElement {
  const button = el("button", `btn btn-sm${primary ? " btn-primary" : ""}`, label);
  button.type = "button";
  button.disabled = true;
  button.title = PENDING_HINT;
  button.setAttribute("aria-label", `${label} (upload pending)`);
  return button;
}

function archLabel(model: AiModel): string {
  return model.architecture === "moe"
    ? `MoE · ${model.paramsLabel} (${model.activeParamsLabel})`
    : `Dense · ${model.paramsLabel}`;
}

function memPill(label: string, value: string, kind = ""): HTMLSpanElement {
  const pill = el("span", `ai-mem-pill${kind ? ` ai-mem-pill-${kind}` : ""}`);
  pill.append(el("span", "ai-mem-label", label), el("strong", "ai-mem-val", value));
  return pill;
}

function kvRow(
  keyText: string,
  fullValue: string,
  placeholder: string,
  buttons: HTMLButtonElement[],
): HTMLElement {
  const row = el("div", "ai-kv-row");
  const left = el("span", "ai-kv-left");
  left.append(el("span", "ai-kv-key", keyText));
  if (fullValue) {
    const val = el("code", "ai-kv-val", truncateHex(fullValue));
    val.title = fullValue;
    val.setAttribute("aria-label", `${keyText}: ${fullValue}`);
    left.append(val);
  } else {
    left.append(el("span", "ai-kv-val faint", placeholder));
  }
  row.append(left);
  if (buttons.length) {
    const acts = el("span", "ai-kv-actions");
    for (const b of buttons) acts.append(b);
    row.append(acts);
  }
  return row;
}

function fileRightColumn(quant: ModelQuant, file: ModelPart, index: number, total: number): HTMLElement {
  const col = el("div", "ai-file-col");
  const available = isAvailable(quant);

  if (total > 1) {
    const partHead = el("div", "ai-part-head");
    partHead.append(
      el("span", "ai-part", `Part ${index + 1} of ${total}`),
      el("code", "ai-filename", file.filename),
      el("span", "faint ai-file-size", formatBytes(file.sizeBytes)),
    );
    col.append(partHead);
  }

  const actions = el("div", "ai-actions");
  if (available) {
    if (total === 1) {
      actions.append(copyButton("Copy ant CLI command", () => antDownloadCommands(quant), true));
    } else {
      actions.append(copyButton(`Copy part ${index + 1} CLI`, () => antDownloadCommand(file.address, file.filename), true));
    }
    actions.append(copyButton("Copy address", () => file.address));
    const url = browserDownloadUrl(file);
    if (url) {
      const link = el("a", "btn btn-sm ai-btn-ghost", "Browser");
      link.href = url;
      link.title = "Opens the Autonomirror download page. Slower than the CLI or app for multi-GB files.";
      link.append(el("span", "btn-meta", "· slower"));
      actions.append(link);
    }
  } else {
    if (total === 1) actions.append(disabledButton("Copy ant CLI command", true));
    actions.append(disabledButton("Copy address"), disabledButton("Browser · slower"));
  }
  col.append(actions);

  const kvList = el("div", "ai-kv-list");
  if (available) {
    kvList.append(
      kvRow("Autonomi", file.address, "Not uploaded yet", [
        copyButton("Copy", () => file.address, false, "ai-mini-btn"),
      ]),
    );
    if (file.sha256) {
      const verifyBtn = copyButton(
        "Copy verify cmd",
        () => verifySha256Command(file.sha256, file.filename, verifyOs),
        false,
        "ai-mini-btn",
      );
      verifyBtn.title = verifySha256Command(file.sha256, file.filename, verifyOs);
      kvList.append(
        kvRow("SHA-256", file.sha256, "", [
          copyButton("Hash", () => file.sha256, false, "ai-mini-btn"),
          verifyBtn,
        ]),
      );
    }
  } else {
    kvList.append(kvRow("Status", "", "Queued for upload & SHA-256 verification", []));
  }
  col.append(kvList);
  return col;
}

function runDrawer(model: AiModel, quant: ModelQuant): HTMLElement {
  const details = el("details", "ai-run-drawer");
  const phone = isPhoneCapable(quant);
  details.append(
    el("summary", "", `Run this file (llama.cpp, Ollama, LM Studio${phone ? ", PocketPal AI" : ""})`),
  );

  const cmds = runCommands(model, quant);
  const grid = el("div", "ai-run-grid");

  const addCmdBox = (label: string, code: string, copyable = true) => {
    const box = el("div", "ai-cmd-box");
    const textWrap = el("div", "ai-cmd-text");
    textWrap.append(el("span", "ai-cmd-label", label), el("code", "ai-cmd-code", code));
    box.append(textWrap);
    if (copyable) box.append(copyButton("Copy", () => code, false, "ai-mini-btn"));
    grid.append(box);
  };

  addCmdBox("llama.cpp server (local web UI on port 8080)", cmds.llamaServer);
  addCmdBox("Ollama (import local GGUF)", cmds.ollama);
  addCmdBox(
    phone ? "LM Studio / PocketPal AI (Phone)" : "LM Studio",
    phone
      ? `Drop ${quant.filename} into LM Studio — or copy/AirDrop to your phone and open in PocketPal AI → Models → + → Add Local Model`
      : `Drop ${quant.filename} into LM Studio's models folder and select it from the model picker`,
    false,
  );

  details.append(grid);
  return details;
}

function quantPanel(model: AiModel, quant: ModelQuant, panelId?: string, labelledBy?: string): HTMLElement {
  const box = el("div", "ai-quant");
  if (panelId) {
    box.id = panelId;
    box.setAttribute("role", "tabpanel");
  }
  if (labelledBy) box.setAttribute("aria-labelledby", labelledBy);

  const files = quantFiles(quant);
  const available = isAvailable(quant);

  const head = el("div", "ai-quant-head");
  const idGroup = el("div", "ai-quant-id");
  idGroup.append(el("span", "ai-quant-tag mono", quant.tag));
  const sizeEl = el("span", "ai-quant-size", formatBytes(quant.sizeBytes));
  sizeEl.title = formatExactBytes(quant.sizeBytes);
  idGroup.append(sizeEl);
  if (files.length === 1) {
    const fname = el("code", "ai-filename", files[0].filename);
    fname.title = formatExactBytes(files[0].sizeBytes);
    idGroup.append(fname);
  } else {
    idGroup.append(badge(`${files.length} parts`));
  }
  if (!available) idGroup.append(badge("Upload pending", "warn"));
  head.append(idGroup);

  const hfLink = hfBlobUrl(quant);
  if (hfLink) {
    head.append(externalLink(hfLink, files.length === 1 ? "Verify on HF ↗" : "Source files ↗", "ai-source"));
  }
  box.append(head);

  const grid = el("div", "ai-quant-grid");

  // Left column: memory specs, notes, optional mmproj note
  const left = el("div", "ai-quant-left");
  const pills = el("div", "ai-mem-pills");
  pills.append(
    memPill("GPU VRAM", `${quant.minGpuVramGb} GB+`),
    memPill("Unified RAM", `${quant.minUnifiedRamGb} GB+`),
  );
  if (isPhoneCapable(quant)) {
    pills.append(memPill("Phone", `${quant.phoneMinRamGb} GB+ RAM`, "phone"));
  }
  if (model.architecture === "moe") {
    pills.append(badge("MoE: offloads to RAM well", "moe"));
  }
  const displayNote = needsMmproj(model)
    ? quant.memoryNote.replace(/\s*Image(?: and audio)? input also needs? the separate mmproj file, which isn't listed here yet\./i, "").trim()
    : quant.memoryNote;
  left.append(pills, el("p", "ai-memory-note", displayNote));

  if (needsMmproj(model)) {
    const mm = el("div", "ai-mmproj-row");
    mm.append(el("span", "ai-mmproj-dot", ""));
    const msg = el("span");
    msg.append(
      el("strong", "", "Text works out of the box. "),
      "Vision/audio needs the companion ",
      el("code", "", "mmproj"),
      " file from Hugging Face (not mirrored on Autonomi yet).",
    );
    mm.append(msg);
    left.append(mm);
  }
  grid.append(left);

  // Right column: download actions & address / SHA-256
  const right = el("div", "ai-quant-right");
  if (files.length > 1 && available) {
    const all = el("div", "ai-actions ai-actions-all");
    all.append(copyButton(`Copy ant CLI commands (all ${files.length} parts)`, () => antDownloadCommands(quant), true));
    right.append(all);
  }
  files.forEach((file, i) => right.append(fileRightColumn(quant, file, i, files.length)));
  grid.append(right);
  box.append(grid);

  if (available) {
    box.append(runDrawer(model, quant));
  }

  if (quant.uploadedBy) {
    const foot = el("div", "ai-quant-foot faint");
    foot.append(el("span", "", `Uploaded by ${quant.uploadedBy}${quant.uploadedAt ? ` on ${quant.uploadedAt}` : ""}`));
    box.append(foot);
  }
  return box;
}

function selectUseCase(cap: UseCaseFilter): void {
  filters.useCase = cap;
  document.querySelectorAll<HTMLButtonElement>("#use-filter .ai-chip").forEach((chip) => {
    const active = chip.dataset.cap === cap;
    chip.classList.toggle("is-active", active);
    chip.setAttribute("aria-pressed", String(active));
  });
  render();
}

function modelCard({ model, quants }: FilteredModel): HTMLElement {
  const isAllPending = quants.every((q) => !isAvailable(q));
  const card = el("article", `card card-pad ai-model${isAllPending ? " is-upcoming" : ""}`);
  // Anchor target for shareable links such as /ai/#gemma-4-e4b.
  card.id = model.id;
  card.setAttribute("aria-labelledby", `model-${model.id}`);

  let idx = activeQuant[model.id] ?? 0;
  if (idx >= quants.length) idx = 0;
  const activeQ = quants[idx];
  const fit = isAvailable(activeQ) ? memoryFitLabel(activeQ, filters.memoryTier) : "";

  const head = el("div", "ai-model-head");
  const titleWrap = el("div", "ai-model-title-wrap");
  const title = el("h2", "ai-model-name", model.name);
  title.id = `model-${model.id}`;
  const anchor = el("a", "ai-anchor", "#");
  anchor.href = `#${model.id}`;
  anchor.title = "Link to this model";
  anchor.setAttribute("aria-label", `Link to ${model.name}`);
  titleWrap.append(title, anchor, el("span", "ai-dev muted", `by ${model.developer}`));
  head.append(titleWrap, externalLink(model.sourceUrl, "Model card on HF ↗", "ai-source"));
  card.append(head);

  const meta = el("div", "ai-badges");
  meta.append(badge(archLabel(model), model.architecture));
  meta.append(badge(`${model.context} context`));
  meta.append(licenseBadge(model));
  if (fit) meta.append(badge(`✓ ${fit}`, "fit"));

  for (const cap of displayCapabilities(model.capabilities)) {
    if ((USE_CASES as readonly string[]).includes(cap)) {
      const btn = el("button", "ai-badge ai-badge-cap ai-badge-btn", cap);
      btn.type = "button";
      const isSelected = filters.useCase === cap;
      btn.classList.toggle("is-active", isSelected);
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.title = isSelected ? `Clear ${cap} filter` : `Filter by ${cap}`;
      btn.addEventListener("click", () => selectUseCase(isSelected ? "all" : (cap as UseCase)));
      meta.append(btn);
    } else {
      meta.append(badge(cap, "cap"));
    }
  }
  card.append(meta);

  if (model.summary) {
    const summary = el("p", "ai-summary");
    summary.append(el("span", "ai-summary-label", "Best for: "), model.summary);
    card.append(summary);
  }

  let panelId: string | undefined;
  let activeTabId: string | undefined;

  if (quants.length > 1) {
    const tablist = el("div", "ai-quant-tabs");
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", `Quantization options for ${model.name}`);
    panelId = `panel-${model.id}`;

    const tabButtons: HTMLButtonElement[] = [];
    quants.forEach((qt, i) => {
      const tabId = `tab-${model.id}-${i}`;
      if (i === idx) activeTabId = tabId;
      const tab = el("button", `ai-quant-tab${i === idx ? " is-active" : ""}`);
      tab.type = "button";
      tab.id = tabId;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(i === idx));
      tab.setAttribute("aria-controls", panelId!);
      tab.tabIndex = i === idx ? 0 : -1;
      tab.append(
        el("span", "ai-qt-tag mono", qt.tag),
        el("span", "ai-qt-meta", `${formatBytes(qt.sizeBytes)} · ${qt.minGpuVramGb} GB+ VRAM`),
      );
      if (!isAvailable(qt)) tab.append(badge("Pending", "warn"));

      const activate = (nextIdx: number, focus = false) => {
        activeQuant[model.id] = nextIdx;
        render();
        if (focus) document.getElementById(`tab-${model.id}-${nextIdx}`)?.focus();
      };

      tab.addEventListener("click", () => activate(i));
      tab.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          activate((i + 1) % quants.length, true);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          activate((i - 1 + quants.length) % quants.length, true);
        } else if (e.key === "Home") {
          e.preventDefault();
          activate(0, true);
        } else if (e.key === "End") {
          e.preventDefault();
          activate(quants.length - 1, true);
        }
      });

      tabButtons.push(tab);
      tablist.append(tab);
    });
    card.append(tablist);
  }

  card.append(quantPanel(model, activeQ, panelId, activeTabId));
  return card;
}

const totalFiles = models.reduce((n, m) => n + m.quants.length, 0);

function hasActiveFilters(): boolean {
  return (
    filters.architecture !== "all" ||
    filters.memoryTier !== "all" ||
    (filters.useCase ?? "all") !== "all" ||
    filters.search.trim() !== "" ||
    filters.showPending ||
    (filters.sort ?? "recommended") !== "recommended"
  );
}

function render(): void {
  const shown = filterModels(models, filters);
  const list = $("ai-list");
  list.replaceChildren(...shown.map(modelCard));

  $("phone-notice").hidden = filters.memoryTier !== "phone";
  $("reset-filters").hidden = !hasActiveFilters();

  const withPending = !filters.showPending && pendingModels > 0
    ? filterModels(models, { ...filters, showPending: true })
    : shown;
  const hiddenMatching = Math.max(0, withPending.length - shown.length);

  const emptyBox = $("ai-empty");
  emptyBox.hidden = shown.length > 0;
  if (shown.length === 0) {
    const showPendingBtn = $("ai-empty-show-pending");
    if (hiddenMatching > 0) {
      $("ai-empty-text").textContent = `No live models match these filters, but ${plural(hiddenMatching, "upcoming model")} ${hiddenMatching === 1 ? "does" : "do"}.`;
      showPendingBtn.hidden = false;
    } else {
      $("ai-empty-text").textContent = "No models match these filters. Try a higher memory tier or reset filters.";
      showPendingBtn.hidden = true;
    }
  }

  const files = shown.reduce((n, m) => n + m.quants.length, 0);
  const narrowing =
    filters.architecture !== "all" ||
    filters.memoryTier !== "all" ||
    (filters.useCase ?? "all") !== "all" ||
    filters.search.trim() !== "";

  if (!filters.showPending && pendingModels > 0) {
    if (hiddenMatching > 0) {
      $("ai-count").textContent = `Showing ${plural(shown.length, "model")} (${hiddenMatching} upcoming hidden)`;
    } else if (narrowing) {
      const liveTotal = filterModels(models, {
        architecture: "all",
        memoryTier: "all",
        useCase: "all",
        search: "",
        showPending: false,
      }).length;
      $("ai-count").textContent = `Showing ${shown.length} of ${liveTotal} live models`;
    } else {
      $("ai-count").textContent = `Showing ${plural(shown.length, "model")}`;
    }
  } else {
    $("ai-count").textContent =
      shown.length === models.length && files === totalFiles
        ? `${models.length} models · ${totalFiles} files`
        : `Showing ${shown.length} of ${models.length} models · ${files} of ${totalFiles} files`;
  }
}

function bindRadios(groupId: string, onChange: (value: string) => void): void {
  $(groupId).addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    if (input.matches("input[type=radio]")) onChange(input.value);
  });
}

function setShowPending(on: boolean): void {
  filters.showPending = on;
  pendingToggle.checked = on;
}

function resetAllFilters(): void {
  filters.architecture = "all";
  filters.memoryTier = "all";
  filters.useCase = "all";
  filters.search = "";
  filters.showPending = false;
  filters.sort = "recommended";

  const memAll = document.querySelector<HTMLInputElement>('#mem-filter input[value="all"]');
  if (memAll) memAll.checked = true;
  const archAll = document.querySelector<HTMLInputElement>('#arch-filter input[value="all"]');
  if (archAll) archAll.checked = true;
  document.querySelectorAll<HTMLButtonElement>("#use-filter .ai-chip").forEach((c) => {
    const active = c.dataset.cap === "all";
    c.classList.toggle("is-active", active);
    c.setAttribute("aria-pressed", String(active));
  });
  $<HTMLInputElement>("ai-search").value = "";
  $<HTMLSelectElement>("ai-sort").value = "recommended";
  pendingToggle.checked = false;
  render();
}

bindRadios("arch-filter", (v) => {
  filters.architecture = v === "moe" || v === "dense" ? (v as Architecture) : "all";
  render();
});

bindRadios("mem-filter", (v) => {
  const n = Number(v);
  const choice: MemoryFilter =
    v === "phone" ? "phone" : (MEMORY_TIERS as readonly number[]).includes(n) ? (n as MemoryTier) : "all";
  filters.memoryTier = choice;
  render();
});

$("use-filter").addEventListener("click", (e) => {
  const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".ai-chip");
  if (!chip || !chip.dataset.cap) return;
  const val = chip.dataset.cap;
  selectUseCase(val === "all" || (USE_CASES as readonly string[]).includes(val) ? (val as UseCaseFilter) : "all");
});

$<HTMLInputElement>("ai-search").addEventListener("input", (e) => {
  filters.search = (e.target as HTMLInputElement).value;
  render();
});

$<HTMLSelectElement>("ai-sort").addEventListener("change", (e) => {
  const v = (e.target as HTMLSelectElement).value;
  filters.sort = v === "smallest" || v === "largest" || v === "newest" ? (v as SortOrder) : "recommended";
  render();
});

verifyOsSelect.addEventListener("change", () => {
  const v = verifyOsSelect.value;
  verifyOs = v === "linux" || v === "windows" ? v : "macos";
  render();
});

pendingToggle.addEventListener("change", () => {
  filters.showPending = pendingToggle.checked;
  render();
});

$("reset-filters").addEventListener("click", resetAllFilters);
$("ai-empty-reset").addEventListener("click", resetAllFilters);
$("ai-empty-show-pending").addEventListener("click", () => {
  setShowPending(true);
  render();
});

$("jump-guide").addEventListener("click", () => {
  const guide = document.getElementById("guide") as HTMLDetailsElement | null;
  if (guide) guide.open = true;
});

const copyTestBtn = document.getElementById("copy-test-cmd") as HTMLButtonElement | null;
const testCmdCode = document.getElementById("ant-test-cmd");
if (copyTestBtn && testCmdCode) {
  copyTestBtn.dataset.copyLabel = "Copy";
  bindCopy(copyTestBtn, () => testCmdCode.textContent ?? "");
}

render();

// Cards are built by script, so the browser's own jump to #model-id on load finds nothing yet.
function scrollToHash(): void {
  let id = location.hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep the raw hash if it isn't valid percent-encoding.
  }
  if (!id) return;
  // A link to a model that is hidden only because its upload is pending reveals the upcoming models,
  // so shared links such as /ai/#qwen4-35b-a3b still land on the card.
  if (!document.getElementById(id) && !filters.showPending) {
    const target = models.find((m) => m.id === id);
    if (target && hasPendingQuant(target)) {
      setShowPending(true);
      render();
    }
  }
  document.getElementById(id)?.scrollIntoView({ block: "start" });
}
scrollToHash();
window.addEventListener("hashchange", scrollToHash);
