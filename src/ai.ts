import "./styles.css";
import "./generator.css";
import "./ai.css";
import catalogue from "./data/ai-models.json";
import {
  antDownloadCommands,
  browserDownloadUrl,
  countPendingQuants,
  filterModels,
  hasPendingQuant,
  isAvailable,
  isPhoneCapable,
  MEMORY_TIERS,
  quantFiles,
  validateCatalogue,
  type AiModel,
  type Architecture,
  type FilteredModel,
  type Filters,
  type MemoryFilter,
  type MemoryTier,
  type ModelPart,
  type ModelQuant,
} from "./lib/ai-models";
import { formatBytes, formatExactBytes } from "./lib/format";
import { $, bindCopy } from "./lib/ui";
import { initThemeToggle } from "./lib/theme";

initThemeToggle();

const models = catalogue as AiModel[];
const problems = validateCatalogue(catalogue);
if (problems.length) console.warn("ai-models.json has problems:", problems);

const filters: Filters = { architecture: "all", memoryTier: "all", search: "", showPending: false };

// Upcoming = models with at least one quant not yet on Autonomi. The toggle only exists while there are some.
const pendingModels = models.filter(hasPendingQuant).length;
const pendingToggle = $<HTMLInputElement>("show-pending");
$("pending-toggle-wrap").hidden = pendingModels === 0;
$("show-pending-label").textContent = `Show upcoming models (${pendingModels})`;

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

function copyButton(label: string, getText: () => string, primary = false): HTMLButtonElement {
  const button = el("button", `btn btn-sm${primary ? " btn-primary" : ""}`, label);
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
    ? `MoE · ${model.paramsLabel} total, ${model.activeParamsLabel}`
    : `Dense · ${model.paramsLabel}`;
}

function fileBlock(quant: ModelQuant, file: ModelPart, index: number, total: number): HTMLElement {
  const block = el("div", "ai-file");
  const available = isAvailable(quant);

  const head = el("div", "ai-file-head");
  if (total > 1) head.append(el("span", "ai-part", `Part ${index + 1} of ${total}`));
  const name = el("code", "ai-filename", file.filename);
  name.title = formatExactBytes(file.sizeBytes);
  head.append(name, el("span", "faint ai-file-size", formatBytes(file.sizeBytes)));
  block.append(head);

  const addr = el("div", "ai-address");
  addr.append(el("span", "ai-address-label", "Autonomi address"));
  if (file.address) {
    const code = el("code", "ai-address-value", file.address);
    code.title = "Paste this address into the Autonomi app to download the file.";
    addr.append(code);
  } else {
    addr.append(el("span", "ai-address-value faint", "Not uploaded yet"));
  }
  block.append(addr);

  const actions = el("div", "ai-actions");
  if (available) {
    if (total === 1) actions.append(copyButton("Copy ant CLI command", () => antDownloadCommands(quant), true));
    actions.append(copyButton("Copy Autonomi address", () => file.address));
    const url = browserDownloadUrl(file);
    if (url) {
      const link = el("a", "btn btn-sm", "Browser download");
      link.href = url;
      link.title = "Opens the Autonomirror download page. Slower than the CLI or app for multi-GB files.";
      link.append(el("span", "btn-meta", "· slower"));
      actions.append(link);
    }
    if (file.sha256) actions.append(copyButton("Copy SHA-256", () => file.sha256));
  } else {
    if (total === 1) actions.append(disabledButton("Copy ant CLI command", true));
    actions.append(disabledButton("Copy Autonomi address"), disabledButton("Browser download · slower"));
  }
  block.append(actions);

  if (file.sha256) {
    const sha = el("p", "ai-sha faint");
    sha.append("SHA-256 ", el("code", "", file.sha256));
    block.append(sha);
  }
  return block;
}

function quantBlock(model: AiModel, quant: ModelQuant): HTMLElement {
  const box = el("div", "ai-quant");
  const files = quantFiles(quant);
  const available = isAvailable(quant);

  const head = el("div", "ai-quant-head");
  head.append(el("span", "ai-quant-tag mono", quant.tag));
  head.append(el("span", "ai-quant-size", formatBytes(quant.sizeBytes)));
  if (files.length > 1) head.append(badge(`${files.length} parts`));
  if (!available) head.append(badge("Upload pending", "warn"));
  if (quant.quantSourceUrl) {
    const src = el("a", "ai-source", "Source file ↗");
    src.href = quant.quantSourceUrl;
    src.target = "_blank";
    src.rel = "noopener";
    head.append(src);
  }
  box.append(head);

  const mem = el("div", "ai-memory");
  const stats = el("div", "ai-memory-stats");
  const gpu = el("span", "ai-mem-stat");
  gpu.append(el("span", "ai-mem-key", "GPU VRAM"), el("strong", "", `${quant.minGpuVramGb} GB+`));
  const uni = el("span", "ai-mem-stat");
  uni.append(el("span", "ai-mem-key", "Unified / system RAM"), el("strong", "", `${quant.minUnifiedRamGb} GB+`));
  stats.append(gpu, uni);
  if (isPhoneCapable(quant)) {
    const phone = el("span", "ai-mem-stat ai-mem-phone");
    phone.title = "Runs on an iPhone or Android phone with this much RAM. See the memory guide.";
    phone.append(el("span", "ai-mem-key", "Phone: "), el("strong", "", `${quant.phoneMinRamGb} GB+ RAM`));
    stats.append(phone);
  }
  if (model.architecture === "moe") stats.append(badge("MoE: offloads to RAM well", "moe"));
  mem.append(stats, el("p", "ai-memory-note", quant.memoryNote));
  box.append(mem);

  if (files.length > 1 && available) {
    const all = el("div", "ai-actions ai-actions-all");
    all.append(copyButton(`Copy ant CLI commands (all ${files.length} parts)`, () => antDownloadCommands(quant), true));
    box.append(all);
  }

  files.forEach((file, i) => box.append(fileBlock(quant, file, i, files.length)));

  if (quant.uploadedBy) {
    box.append(el("p", "ai-uploaded faint", `Uploaded by ${quant.uploadedBy}${quant.uploadedAt ? ` on ${quant.uploadedAt}` : ""}`));
  }
  return box;
}

function modelCard({ model, quants }: FilteredModel): HTMLElement {
  const card = el("article", "card card-pad ai-model");
  // Anchor target for shareable links such as /ai/#gemma-4-e4b.
  card.id = model.id;
  card.setAttribute("aria-labelledby", `model-${model.id}`);

  const head = el("div", "ai-model-head");
  const title = el("h2", "ai-model-name", model.name);
  title.id = `model-${model.id}`;
  const anchor = el("a", "ai-anchor", "#");
  anchor.href = `#${model.id}`;
  anchor.title = "Link to this model";
  anchor.setAttribute("aria-label", `Link to ${model.name}`);
  head.append(title, anchor, el("span", "ai-dev muted", `by ${model.developer}`));
  card.append(head);

  const meta = el("div", "ai-badges");
  meta.append(badge(archLabel(model), model.architecture));
  meta.append(badge(`${model.context} context`));
  meta.append(licenseBadge(model));
  for (const cap of model.capabilities) meta.append(badge(cap, "cap"));
  const src = el("a", "ai-source", "Model card on Hugging Face ↗");
  src.href = model.sourceUrl;
  src.target = "_blank";
  src.rel = "noopener";
  meta.append(src);
  card.append(meta);

  if (model.summary) {
    const summary = el("p", "ai-summary");
    summary.append(el("span", "ai-summary-label", "Best for: "), model.summary);
    card.append(summary);
  }

  for (const q of quants) card.append(quantBlock(model, q));
  return card;
}

function render(): void {
  const list = $("ai-list");
  const shown = filterModels(models, filters);
  list.replaceChildren(...shown.map(modelCard));

  const files = shown.reduce((n, m) => n + m.quants.length, 0);
  // Everything that matches the other filters once upcoming uploads are included.
  const withPending = filterModels(models, { ...filters, showPending: true });
  const pendingFiles = withPending.reduce((n, m) => n + m.quants.length, 0) - files;
  const hiddenUpcoming = !filters.showPending && pendingFiles > 0;

  const empty = $("ai-empty");
  empty.hidden = shown.length > 0;
  empty.textContent =
    hiddenUpcoming && shown.length === 0
      ? `No downloadable models match these filters, but ${plural(pendingFiles, "upcoming file")} ${pendingFiles === 1 ? "does" : "do"}. Tick "Show upcoming models" to see ${pendingFiles === 1 ? "it" : "them"}.`
      : 'No models match these filters. Try "All" memory or clear the search.';

  if (hiddenUpcoming) {
    $("ai-count").textContent = `Showing ${plural(shown.length, "model")} (${pendingFiles} upcoming hidden)`;
  } else if (countPendingQuants(models) > 0 && !filters.showPending) {
    // Nothing upcoming is hidden by the current filters: count only what's live.
    const liveModels = withPending.length;
    $("ai-count").textContent =
      shown.length === liveModels
        ? `Showing ${shown.length} of ${plural(liveModels, "live model")}`
        : `Showing ${shown.length} of ${plural(liveModels, "live model")} · ${plural(files, "file")}`;
  } else {
    const totalFiles = models.reduce((n, m) => n + m.quants.length, 0);
    $("ai-count").textContent =
      files === totalFiles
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

bindRadios("arch-filter", (v) => {
  filters.architecture = v === "moe" || v === "dense" ? (v as Architecture) : "all";
  render();
});
bindRadios("mem-filter", (v) => {
  const n = Number(v);
  const choice: MemoryFilter = v === "phone" ? "phone" : (MEMORY_TIERS as readonly number[]).includes(n) ? (n as MemoryTier) : "all";
  filters.memoryTier = choice;
  render();
});
$<HTMLInputElement>("ai-search").addEventListener("input", (e) => {
  filters.search = (e.target as HTMLInputElement).value;
  render();
});
pendingToggle.addEventListener("change", () => {
  filters.showPending = pendingToggle.checked;
  render();
});

function setShowPending(on: boolean): void {
  filters.showPending = on;
  pendingToggle.checked = on;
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
