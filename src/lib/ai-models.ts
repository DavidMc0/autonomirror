import { isAddress } from "./address";
import { buildDownloadUrl } from "./params";

/**
 * Catalogue for the /ai/ model directory (src/data/ai-models.json).
 * A quant is one downloadable GGUF. Large GGUFs are sometimes published as
 * numbered shards ("parts"); then each part has its own Autonomi address.
 */

export type Architecture = "moe" | "dense";

export interface ModelPart {
  filename: string;
  sizeBytes: number;
  /** 64-hex Autonomi address, or "" while the upload is pending. */
  address: string;
  /** SHA-256 of the file, or "" if not recorded yet. */
  sha256: string;
}

export interface ModelQuant {
  tag: string;
  /** Name to save the file as. For split GGUFs this is the first shard. */
  filename: string;
  /** Total size in bytes (all parts together). */
  sizeBytes: number;
  quantSourceUrl?: string;
  /** Smallest memory-filter tier this quant belongs to: 4 (phone-sized), 8, 12, 16, 24 or 48. */
  memoryTierGb: number;
  minGpuVramGb: number;
  minUnifiedRamGb: number;
  /** Minimum phone RAM in GB, e.g. 4 for Qwen3.5 2B. Set only on quants that run well on a phone. */
  phoneMinRamGb?: number;
  memoryNote: string;
  /** Single-file quants only. Split quants carry the address on each part. */
  address?: string;
  sha256?: string;
  parts?: ModelPart[];
  uploadedBy: string;
  uploadedAt: string;
}

export interface AiModel {
  id: string;
  name: string;
  /** One plain sentence on why someone would pick this model ("Best for …"). */
  summary?: string;
  developer: string;
  architecture: Architecture;
  paramsLabel: string;
  activeParamsLabel?: string;
  context: string;
  capabilities: string[];
  license: string;
  /** Official text of the licence, e.g. https://www.apache.org/licenses/LICENSE-2.0 */
  licenseUrl: string;
  /** Extra terms on top of the licence, e.g. a model usage policy. */
  usagePolicyUrl?: string;
  sourceUrl: string;
  quants: ModelQuant[];
}

export const MEMORY_TIERS = [8, 12, 16, 24, 48] as const;
export type MemoryTier = (typeof MEMORY_TIERS)[number];
/** Tiers a quant may declare. 4 is for phone-sized models, which the 8 GB filter also shows. */
export const QUANT_MEMORY_TIERS = [4, ...MEMORY_TIERS] as const;

/** GPU VRAM and unified RAM upper bounds for each selectable memory filter tier. */
export const MEMORY_TIER_LIMITS: Record<MemoryTier, { vram: number; unified: number }> = {
  8: { vram: 8, unified: 8 },
  12: { vram: 12, unified: 12 },
  16: { vram: 16, unified: 16 },
  24: { vram: 24, unified: 32 },
  48: { vram: 48, unified: 64 },
};

/** The "Your memory" choice: every tier, only phone-capable quants, or a tier and everything smaller. */
export type MemoryFilter = MemoryTier | "all" | "phone";

export const USE_CASES = ["coding", "reasoning", "agents", "vision", "audio", "writing"] as const;
export type UseCase = (typeof USE_CASES)[number];
export type UseCaseFilter = UseCase | "all";

export type SortOrder = "recommended" | "smallest" | "largest" | "newest";
export type VerifyOs = "macos" | "linux" | "windows";

export interface Filters {
  architecture: Architecture | "all";
  /** Show quants that fit in this tier (or smaller). "all" shows every tier; "phone" shows phone-capable quants. */
  memoryTier: MemoryFilter;
  /** Optional task/capability filter. Defaults to "all". */
  useCase?: UseCaseFilter;
  search: string;
  /**
   * Include quants whose upload is still pending (no Autonomi address yet).
   * Off by default, so visitors only see files they can download now.
   */
  showPending: boolean;
  /** Display order. Defaults to "recommended" (catalogue order). */
  sort?: SortOrder;
}

export const NO_FILTERS: Filters = {
  architecture: "all",
  memoryTier: "all",
  useCase: "all",
  search: "",
  showPending: false,
  sort: "recommended",
};

const SHA256_RE = /^[0-9a-f]{64}$/;

/** The files that make up a quant: its parts, or the quant itself. */
export function quantFiles(q: ModelQuant): ModelPart[] {
  if (q.parts?.length) return q.parts;
  return [{ filename: q.filename, sizeBytes: q.sizeBytes, address: q.address ?? "", sha256: q.sha256 ?? "" }];
}

/** True if the quant is marked as running on a phone (phoneMinRamGb set). */
export function isPhoneCapable(q: ModelQuant): boolean {
  return typeof q.phoneMinRamGb === "number" && q.phoneMinRamGb > 0;
}

/** True once every file of the quant has an Autonomi address. */
export function isAvailable(q: ModelQuant): boolean {
  return quantFiles(q).every((f) => isAddress(f.address));
}

/** Normalize raw capability labels so "image" maps cleanly to "vision". */
export function normalizeCapability(cap: string): string {
  const lower = cap.trim().toLowerCase();
  return lower === "image" ? "vision" : lower;
}

/**
 * Deduplicated capability tags for display on cards:
 * - maps "image" to "vision"
 * - omits redundant "text" and "multimodal" when "vision" or "audio" is already present
 */
export function displayCapabilities(capabilities: readonly string[]): string[] {
  const normalized = capabilities.map(normalizeCapability);
  const hasRichModality = normalized.includes("vision") || normalized.includes("audio");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const cap of normalized) {
    if (hasRichModality && (cap === "text" || cap === "multimodal")) continue;
    if (!seen.has(cap)) {
      seen.add(cap);
      out.push(cap);
    }
  }
  return out;
}

/** True if a model matches the selected use-case chip. */
export function modelHasUseCase(model: AiModel, useCase: UseCaseFilter): boolean {
  if (useCase === "all") return true;
  return model.capabilities.some((c) => normalizeCapability(c) === useCase);
}

/** True if the model has vision/image/audio capabilities that require a companion mmproj GGUF. */
export function needsMmproj(model: AiModel): boolean {
  return model.capabilities.some((c) => {
    const n = normalizeCapability(c);
    return n === "vision" || n === "audio";
  });
}

/** True if a quant fits the selected memory filter. */
export function quantMatchesMemory(q: ModelQuant, filter: MemoryFilter): boolean {
  if (filter === "all") return true;
  if (filter === "phone") return isPhoneCapable(q);
  const limits = MEMORY_TIER_LIMITS[filter];
  return q.minGpuVramGb <= limits.vram || q.minUnifiedRamGb <= limits.unified;
}

/** Short hardware-fit badge label when a memory filter is active, or "" when filter is "all". */
export function memoryFitLabel(q: ModelQuant, filter: MemoryFilter): string {
  if (filter === "all") return "";
  if (filter === "phone") {
    return isPhoneCapable(q) ? `Fits ${q.phoneMinRamGb} GB+ Phone RAM` : "";
  }
  const limits = MEMORY_TIER_LIMITS[filter];
  const fitsVram = q.minGpuVramGb <= limits.vram;
  const fitsUnified = q.minUnifiedRamGb <= limits.unified;
  if (fitsVram && fitsUnified) {
    return limits.vram === limits.unified
      ? `Fits ${limits.vram} GB VRAM & RAM`
      : `Fits ${limits.vram} GB VRAM & ${limits.unified} GB Unified`;
  }
  if (fitsVram) return `Fits ${limits.vram} GB GPU VRAM`;
  if (fitsUnified) return `Fits ${limits.unified} GB Unified RAM`;
  return "";
}

/** Middle-truncate a 64-char hex string for display while keeping the full value in title/copy. */
export function truncateHex(hex: string, head = 8, tail = 8): string {
  if (!hex || hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

/**
 * `ant file download <address> -o <filename>`, the fastest way to fetch a large file.
 * ant 0.3.13 takes the output name with -o/--output; a bare second argument is rejected
 * ("unexpected argument").
 */
export function antDownloadCommand(address: string, filename: string): string {
  const out = /\s/.test(filename) ? `"${filename}"` : filename;
  return `ant file download ${address} -o ${out}`;
}

/** One `ant` command per file, newline-separated for split GGUFs. Empty if any part is pending. */
export function antDownloadCommands(q: ModelQuant): string {
  if (!isAvailable(q)) return "";
  return quantFiles(q)
    .map((f) => antDownloadCommand(f.address, f.filename))
    .join("\n");
}

/** One-liner terminal command to verify a downloaded file's SHA-256 hash. */
export function verifySha256Command(sha256: string, filename: string, os: VerifyOs): string {
  const safeName = filename.replace(/"/g, '\\"');
  if (os === "windows") {
    return `(Get-FileHash "${safeName}" -Algorithm SHA256).Hash -eq "${sha256.toUpperCase()}"`;
  }
  if (os === "linux") {
    return `echo "${sha256}  ${safeName}" | sha256sum -c -`;
  }
  return `echo "${sha256}  ${safeName}" | shasum -a 256 -c -`;
}

/** Guess the best default verification shell from a browser user agent string. */
export function detectVerifyOs(userAgent = typeof navigator !== "undefined" ? navigator.userAgent : ""): VerifyOs {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Linux/i.test(userAgent) && !/Android/i.test(userAgent)) return "linux";
  return "macos";
}

/**
 * Direct Hugging Face file blob URL so visitors can independently verify the upstream LFS SHA-256.
 * Falls back to quantSourceUrl when the source is already a /tree/ or /blob/ path or non-HF URL.
 */
export function hfBlobUrl(quant: ModelQuant, filename?: string): string | null {
  const src = quant.quantSourceUrl?.replace(/\/+$/, "");
  if (!src) return null;
  const target = filename ?? quant.filename;
  if (/^https:\/\/huggingface\.co\/[^/]+\/[^/]+$/.test(src) && target) {
    return `${src}/blob/main/${encodeURIComponent(target)}`;
  }
  return src;
}

/** Pre-filled local run commands for a quant (points at the first shard for split GGUFs). */
export function runCommands(model: AiModel, quant: ModelQuant): { llamaServer: string; ollama: string } {
  const file = quant.filename;
  const quoted = /\s/.test(file) ? `"${file}"` : file;
  const ollamaName = model.id.replace(/[^a-z0-9._-]/gi, "-").toLowerCase();
  return {
    llamaServer: `llama-server -m ${quoted} --port 8080`,
    ollama: `printf 'FROM ./%s\n' ${quoted} > Modelfile && ollama create ${ollamaName} -f Modelfile && ollama run ${ollamaName}`,
  };
}

/** Relative URL to /d/ for the slower in-browser download, or null while pending. */
export function browserDownloadUrl(file: ModelPart): string | null {
  if (!isAddress(file.address)) return null;
  return buildDownloadUrl("../", { address: file.address, name: file.filename, size: file.sizeBytes });
}

export interface FilteredModel {
  model: AiModel;
  /** The quants of this model that match the current memory, search and availability filters. */
  quants: ModelQuant[];
}

/** True if any quant of this model is still waiting to be uploaded. */
export function hasPendingQuant(m: AiModel): boolean {
  return m.quants.some((q) => !isAvailable(q));
}

/** Number of individual quants across the catalogue that aren't uploaded yet. */
export function countPendingQuants(models: readonly AiModel[]): number {
  return models.reduce((n, m) => n + m.quants.filter((q) => !isAvailable(q)).length, 0);
}

/** Sort a filtered list of models according to the chosen SortOrder. */
export function sortFilteredModels(list: readonly FilteredModel[], sort: SortOrder = "recommended"): FilteredModel[] {
  const copy = [...list];
  if (sort === "smallest") {
    copy.sort((a, b) => Math.min(...a.quants.map((q) => q.sizeBytes)) - Math.min(...b.quants.map((q) => q.sizeBytes)));
  } else if (sort === "largest") {
    copy.sort((a, b) => Math.max(...b.quants.map((q) => q.sizeBytes)) - Math.max(...a.quants.map((q) => q.sizeBytes)));
  } else if (sort === "newest") {
    const latestDate = (fm: FilteredModel) =>
      fm.quants.reduce((best, q) => (q.uploadedAt > best ? q.uploadedAt : best), "");
    copy.sort((a, b) => latestDate(b).localeCompare(latestDate(a)));
  }
  return copy;
}

/**
 * Filter the catalogue by architecture, memory tier, use case and free-text search.
 * Every space-separated search word must appear somewhere in the model or quant metadata;
 * a search for a quant tag (e.g. "IQ3") keeps only the matching quants.
 */
export function filterModels(models: readonly AiModel[], filters: Filters): FilteredModel[] {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const useCase: UseCaseFilter = filters.useCase ?? "all";
  const out: FilteredModel[] = [];

  for (const model of models) {
    if (filters.architecture !== "all" && model.architecture !== filters.architecture) continue;
    if (!modelHasUseCase(model, useCase)) continue;

    const normalizedCaps = model.capabilities.map(normalizeCapability);
    const modelHay = [
      model.name,
      model.summary ?? "",
      model.developer,
      model.architecture,
      model.architecture === "moe" ? "mixture of experts" : "",
      model.paramsLabel,
      model.activeParamsLabel ?? "",
      model.license,
      ...model.capabilities,
      ...normalizedCaps,
    ]
      .join(" ")
      .toLowerCase();

    const quants = model.quants.filter((q) => {
      if (!filters.showPending && !isAvailable(q)) return false;
      if (!quantMatchesMemory(q, filters.memoryTier)) return false;
      if (!words.length) return true;
      const quantHay = `${modelHay} ${q.tag} ${q.filename} ${q.memoryNote}`.toLowerCase();
      return words.every((w) => quantHay.includes(w));
    });

    if (quants.length) out.push({ model, quants });
  }
  return sortFilteredModels(out, filters.sort ?? "recommended");
}

const isHttpsUrl = (v: unknown): v is string => typeof v === "string" && /^https:\/\/\S+$/.test(v);

/** Sanity-check ai-models.json so bad edits fail in tests rather than silently on the page. */
export function validateCatalogue(data: unknown): string[] {
  const errors: string[] = [];
  if (!Array.isArray(data)) return ["catalogue must be an array of models"];

  const seenIds = new Set<string>();
  const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
  const addressOk = (v: unknown): boolean => v === "" || (typeof v === "string" && isAddress(v));
  const shaOk = (v: unknown): boolean => v === "" || (typeof v === "string" && SHA256_RE.test(v));

  data.forEach((raw, i) => {
    const at = `model[${i}]`;
    if (!raw || typeof raw !== "object") return void errors.push(`${at}: must be an object`);
    const m = raw as Record<string, unknown>;
    if (!str(m.id)) errors.push(`${at}: missing id`);
    else if (seenIds.has(m.id)) errors.push(`${at}: duplicate id "${m.id}"`);
    else seenIds.add(m.id);

    const label = str(m.id) ? `${at} (${m.id})` : at;
    for (const k of ["name", "developer", "paramsLabel", "context", "license"] as const) {
      if (!str(m[k])) errors.push(`${label}: missing ${k}`);
    }
    if (m.summary !== undefined && !str(m.summary)) {
      errors.push(`${label}: summary must be a non-empty string when present`);
    }
    if (m.architecture !== "moe" && m.architecture !== "dense") {
      errors.push(`${label}: architecture must be "moe" or "dense"`);
    }
    if (m.architecture === "moe" && !str(m.activeParamsLabel)) {
      errors.push(`${label}: MoE models must set activeParamsLabel`);
    }
    if (!Array.isArray(m.capabilities) || !m.capabilities.length || !m.capabilities.every(str)) {
      errors.push(`${label}: capabilities must be a non-empty list of strings`);
    }
    if (!str(m.licenseUrl)) {
      errors.push(`${label}: licenseUrl must be a non-empty string`);
    } else if (!isHttpsUrl(m.licenseUrl)) {
      errors.push(`${label}: licenseUrl must be an https:// URL`);
    }
    if (m.usagePolicyUrl !== undefined && !isHttpsUrl(m.usagePolicyUrl)) {
      errors.push(`${label}: usagePolicyUrl must be an https:// URL`);
    }
    if (!isHttpsUrl(m.sourceUrl)) {
      errors.push(`${label}: sourceUrl must be an https:// URL`);
    }
    if (!Array.isArray(m.quants) || !m.quants.length) {
      return void errors.push(`${label}: must have at least one quant`);
    }

    m.quants.forEach((rawQ, j) => {
      const qat = `${label} quant[${j}]`;
      if (!rawQ || typeof rawQ !== "object") return void errors.push(`${qat}: must be an object`);
      const q = rawQ as Record<string, unknown>;
      for (const k of ["tag", "filename", "memoryNote"] as const) {
        if (!str(q[k])) errors.push(`${qat}: missing ${k}`);
      }
      if (str(q.filename) && !q.filename.endsWith(".gguf")) errors.push(`${qat}: filename must end with .gguf`);
      if (!posInt(q.sizeBytes)) errors.push(`${qat}: sizeBytes must be a positive integer`);
      if (!(QUANT_MEMORY_TIERS as readonly number[]).includes(q.memoryTierGb as number)) {
        errors.push(`${qat}: memoryTierGb must be one of ${QUANT_MEMORY_TIERS.join(", ")}`);
      }
      if (!posInt(q.minGpuVramGb) || !posInt(q.minUnifiedRamGb)) {
        errors.push(`${qat}: minGpuVramGb and minUnifiedRamGb must be positive integers`);
      }
      if (q.phoneMinRamGb !== undefined && !posInt(q.phoneMinRamGb)) errors.push(`${qat}: phoneMinRamGb must be a positive integer when present`);
      if (typeof q.uploadedBy !== "string" || typeof q.uploadedAt !== "string") errors.push(`${qat}: uploadedBy and uploadedAt must be strings`);
      if (q.uploadedAt !== "" && !(typeof q.uploadedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(q.uploadedAt))) errors.push(`${qat}: uploadedAt must be YYYY-MM-DD or empty`);

      if (q.parts !== undefined) {
        if (!Array.isArray(q.parts) || q.parts.length < 2) return void errors.push(`${qat}: parts must list at least two files`);
        if (q.address !== undefined || q.sha256 !== undefined) errors.push(`${qat}: split quants keep address and sha256 on each part`);
        let total = 0;
        (q.parts as Record<string, unknown>[]).forEach((p, k) => {
          const pat = `${qat} part[${k}]`;
          if (!str(p.filename) || !(p.filename as string).endsWith(".gguf")) errors.push(`${pat}: filename must be a .gguf name`);
          if (!posInt(p.sizeBytes)) errors.push(`${pat}: sizeBytes must be a positive integer`);
          else total += p.sizeBytes as number;
          if (!addressOk(p.address)) errors.push(`${pat}: address must be 64 lowercase hex characters or empty`);
          if (!shaOk(p.sha256)) errors.push(`${pat}: sha256 must be 64 lowercase hex characters or empty`);
        });
        if (total !== q.sizeBytes) errors.push(`${qat}: sizeBytes must equal the sum of its parts`);
        if ((q.parts[0] as Record<string, unknown>)?.filename !== q.filename) errors.push(`${qat}: filename must be the first part`);
      } else {
        if (!addressOk(q.address)) errors.push(`${qat}: address must be 64 lowercase hex characters or empty`);
        if (!shaOk(q.sha256)) errors.push(`${qat}: sha256 must be 64 lowercase hex characters or empty`);
      }
    });
  });
  return errors;
}
