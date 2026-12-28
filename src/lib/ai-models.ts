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
  /** Smallest memory-filter tier this quant belongs to: 4 (phone-sized), 8, 16, 24 or 48. */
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

export const MEMORY_TIERS = [8, 16, 24, 48] as const;
export type MemoryTier = (typeof MEMORY_TIERS)[number];
/** Tiers a quant may declare. 4 is for phone-sized models, which the 8 GB filter also shows. */
export const QUANT_MEMORY_TIERS = [4, ...MEMORY_TIERS] as const;

/** The "Your memory" choice: every tier, only phone-capable quants, or a tier and everything smaller. */
export type MemoryFilter = MemoryTier | "all" | "phone";

export interface Filters {
  architecture: Architecture | "all";
  /** Show quants whose tier is at most this. "all" shows every tier; "phone" shows quants that run on a phone. */
  memoryTier: MemoryFilter;
  search: string;
  /**
   * Include quants whose upload is still pending (no Autonomi address yet).
   * Off by default, so visitors only see files they can download now.
   */
  showPending: boolean;
}

export const NO_FILTERS: Filters = { architecture: "all", memoryTier: "all", search: "", showPending: false };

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

/**
 * `ant file download <address> -o <filename>`, the fastest way to fetch a large file.
 * ant 0.3.13 takes the output name with -o/--output; a bare second argument is rejected
 * ("unexpected argument").
 */
export function antDownloadCommand(address: string, filename: string): string {
  const out = /\s/.test(filename) ? `"${filename}"` : filename;
  return `ant file download ${address} -o ${out}`;
}

/** One CLI command per file, newline-separated for split quants. */
export function antDownloadCommands(q: ModelQuant): string {
  return quantFiles(q)
    .map((f) => antDownloadCommand(f.address, f.filename))
    .join("\n");
}

/**
 * Browser download page link, relative to /ai/ (so "../d/?a=…"), built with the
 * same helper as the embed snippets. Null while the upload is pending.
 */
export function browserDownloadUrl(file: ModelPart, siteBase = "../"): string | null {
  if (!isAddress(file.address)) return null;
  return buildDownloadUrl(siteBase, { address: file.address, name: file.filename, size: file.sizeBytes });
}

function matchesSearch(model: AiModel, quant: ModelQuant, search: string): boolean {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = [model.name, model.developer, model.architecture, model.paramsLabel, model.activeParamsLabel ?? "", ...model.capabilities, quant.tag, quant.filename]
    .join(" ")
    .toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

export function quantMatches(model: AiModel, quant: ModelQuant, f: Filters): boolean {
  if (!f.showPending && !isAvailable(quant)) return false;
  if (f.architecture !== "all" && model.architecture !== f.architecture) return false;
  if (f.memoryTier === "phone") {
    if (!isPhoneCapable(quant)) return false;
  } else if (f.memoryTier !== "all" && quant.memoryTierGb > f.memoryTier) return false;
  return matchesSearch(model, quant, f.search);
}

export interface FilteredModel {
  model: AiModel;
  quants: ModelQuant[];
}

/** True if the model has at least one quant that isn't fully uploaded yet. */
export function hasPendingQuant(model: AiModel): boolean {
  return model.quants.some((q) => !isAvailable(q));
}

/** Number of quants across the catalogue that aren't fully uploaded yet. */
export function countPendingQuants(models: AiModel[]): number {
  return models.reduce((n, m) => n + m.quants.filter((q) => !isAvailable(q)).length, 0);
}

/** Models with only the quants that pass every filter; models left with none are dropped. */
export function filterModels(models: AiModel[], f: Filters): FilteredModel[] {
  return models
    .map((model) => ({ model, quants: model.quants.filter((q) => quantMatches(model, q, f)) }))
    .filter((m) => m.quants.length > 0);
}

/** Check the catalogue's shape. Returns a list of problems; empty means valid. */
export function validateCatalogue(data: unknown): string[] {
  const errors: string[] = [];
  if (!Array.isArray(data)) return ["catalogue must be an array of models"];
  const ids = new Set<string>();
  const str = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  const addressOk = (v: unknown) => v === "" || (typeof v === "string" && isAddress(v));
  const shaOk = (v: unknown) => v === "" || (typeof v === "string" && SHA256_RE.test(v));
  const posInt = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

  data.forEach((m: Record<string, unknown>, i) => {
    const at = `model[${i}]${typeof m?.id === "string" ? ` (${m.id})` : ""}`;
    if (!m || typeof m !== "object") return void errors.push(`${at}: not an object`);
    for (const key of ["id", "name", "developer", "paramsLabel", "context", "license", "licenseUrl", "sourceUrl"]) {
      if (!str(m[key])) errors.push(`${at}: ${key} must be a non-empty string`);
    }
    if (typeof m.id === "string") {
      if (ids.has(m.id)) errors.push(`${at}: duplicate id`);
      ids.add(m.id);
    }
    if (m.summary !== undefined && !str(m.summary)) errors.push(`${at}: summary must be a non-empty string when present`);
    if (typeof m.id === "string" && !/^[A-Za-z][A-Za-z0-9._-]*$/.test(m.id)) errors.push(`${at}: id must work as a URL anchor (letters, digits, ".", "_" or "-")`);
    if (m.architecture !== "moe" && m.architecture !== "dense") errors.push(`${at}: architecture must be "moe" or "dense"`);
    if (m.architecture === "moe" && !str(m.activeParamsLabel)) errors.push(`${at}: MoE models need activeParamsLabel`);
    if (!Array.isArray(m.capabilities) || !m.capabilities.every(str)) errors.push(`${at}: capabilities must be a list of strings`);
    if (typeof m.sourceUrl === "string" && !m.sourceUrl.startsWith("https://huggingface.co/")) errors.push(`${at}: sourceUrl must be a Hugging Face URL`);
    if (typeof m.licenseUrl === "string" && !m.licenseUrl.startsWith("https://")) errors.push(`${at}: licenseUrl must be an https:// URL`);
    if (m.usagePolicyUrl !== undefined && !(typeof m.usagePolicyUrl === "string" && m.usagePolicyUrl.startsWith("https://"))) errors.push(`${at}: usagePolicyUrl must be an https:// URL when present`);
    if (!Array.isArray(m.quants) || m.quants.length === 0) return void errors.push(`${at}: quants must be a non-empty list`);

    (m.quants as Record<string, unknown>[]).forEach((q, j) => {
      const qat = `${at} quant[${j}]`;
      for (const key of ["tag", "filename", "memoryNote"]) {
        if (!str(q[key])) errors.push(`${qat}: ${key} must be a non-empty string`);
      }
      if (typeof q.filename === "string" && !q.filename.endsWith(".gguf")) errors.push(`${qat}: filename must end in .gguf`);
      if (!posInt(q.sizeBytes)) errors.push(`${qat}: sizeBytes must be a positive integer`);
      if (!(QUANT_MEMORY_TIERS as readonly unknown[]).includes(q.memoryTierGb)) errors.push(`${qat}: memoryTierGb must be one of ${QUANT_MEMORY_TIERS.join(", ")}`);
      for (const key of ["minGpuVramGb", "minUnifiedRamGb"]) {
        if (!posInt(q[key])) errors.push(`${qat}: ${key} must be a positive integer`);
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
