import { describe, expect, it } from "vitest";
import catalogue from "../src/data/ai-models.json";
import {
  antDownloadCommand,
  antDownloadCommands,
  browserDownloadUrl,
  filterModels,
  isAvailable,
  quantFiles,
  validateCatalogue,
  type AiModel,
  type ModelQuant,
} from "../src/lib/ai-models";
import { parseDownloadParams } from "../src/lib/params";

const models = catalogue as AiModel[];
const A = "711c7e20006ff3e0ac6c1f3063286a0c1a3e4c409642e8c526173fa60bb7078a";
const B = "0a8789eb0000000000000000000000000000000000000000000000000000abcd".slice(0, 64);

const clone = (): AiModel[] => structuredClone(models);
const all = { architecture: "all", memoryTier: "all", search: "" } as const;
const names = (r: { model: AiModel }[]) => r.map((m) => m.model.name);
const tags = (r: { quants: ModelQuant[] }[]) => r.flatMap((m) => m.quants.map((q) => q.tag));

describe("ai-models.json schema", () => {
  it("is valid", () => {
    expect(validateCatalogue(catalogue)).toEqual([]);
  });

  it("has the 5-model, 6-file starter catalogue", () => {
    expect(models.map((m) => m.name)).toEqual([
      "Muse Glimmer 1.5 30B",
      "Qwen4 35B-A3B",
      "Qwen3.8 27B",
      "Gemma 4 12B",
      "Gemma 4 E4B",
    ]);
    expect(models.flatMap((m) => m.quants)).toHaveLength(6);
    expect(models.filter((m) => m.architecture === "moe").map((m) => m.name)).toEqual(["Qwen4 35B-A3B"]);
  });

  it("starts with every upload pending", () => {
    for (const q of models.flatMap((m) => m.quants)) expect(isAvailable(q)).toBe(false);
  });

  it("keeps every file under 100 GB", () => {
    for (const f of models.flatMap((m) => m.quants).flatMap(quantFiles)) expect(f.sizeBytes).toBeLessThan(100e9);
  });

  it("reports problems", () => {
    expect(validateCatalogue({})).toEqual(["catalogue must be an array of models"]);

    const badArch = clone();
    (badArch[0] as { architecture: string }).architecture = "sparse";
    expect(validateCatalogue(badArch)).toContain('model[0] (muse-glimmer-1.5-30b): architecture must be "moe" or "dense"');

    const badAddr = clone();
    badAddr[2].quants[0].address = "0x1234";
    expect(validateCatalogue(badAddr).some((e) => e.includes("address must be 64 lowercase hex"))).toBe(true);

    const badTier = clone();
    badTier[2].quants[0].memoryTierGb = 12;
    expect(validateCatalogue(badTier).some((e) => e.includes("memoryTierGb"))).toBe(true);

    const badParts = clone();
    badParts[1].quants[0].sizeBytes = 1;
    expect(validateCatalogue(badParts).some((e) => e.includes("sum of its parts"))).toBe(true);

    const dup = clone();
    dup[1].id = dup[0].id;
    expect(validateCatalogue(dup).some((e) => e.includes("duplicate id"))).toBe(true);
  });
});

describe("architecture filter", () => {
  it("shows only MoE models", () => {
    expect(names(filterModels(models, { ...all, architecture: "moe" }))).toEqual(["Qwen4 35B-A3B"]);
  });

  it("shows only dense models", () => {
    const r = filterModels(models, { ...all, architecture: "dense" });
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B", "Qwen3.8 27B", "Gemma 4 12B", "Gemma 4 E4B"]);
    expect(tags(r)).toHaveLength(5);
  });

  it("shows everything for all", () => {
    expect(filterModels(models, all)).toHaveLength(5);
  });
});

describe("memory tier filter", () => {
  it("8 GB shows only the smallest model", () => {
    expect(names(filterModels(models, { ...all, memoryTier: 8 }))).toEqual(["Gemma 4 E4B"]);
  });

  it("16 GB adds the 12B model and the smaller Glimmer quant", () => {
    const r = filterModels(models, { ...all, memoryTier: 16 });
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B", "Gemma 4 12B", "Gemma 4 E4B"]);
    expect(tags(r)).toEqual(["UD-IQ3_M", "Q4_K_M", "Q4_K_M"]);
  });

  it("24–32 GB adds the 24 GB quants but not the 48 GB MoE", () => {
    const r = filterModels(models, { ...all, memoryTier: 24 });
    expect(names(r)).not.toContain("Qwen4 35B-A3B");
    expect(tags(r)).toHaveLength(5);
  });

  it("48–64 GB shows every file", () => {
    expect(tags(filterModels(models, { ...all, memoryTier: 48 }))).toHaveLength(6);
  });

  it("combines with the architecture filter", () => {
    expect(filterModels(models, { ...all, architecture: "moe", memoryTier: 24 })).toEqual([]);
    expect(names(filterModels(models, { ...all, architecture: "moe", memoryTier: 48 }))).toEqual(["Qwen4 35B-A3B"]);
  });
});

describe("search filter", () => {
  it("matches model name, case-insensitively", () => {
    expect(names(filterModels(models, { ...all, search: "gemma" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B"]);
  });

  it("matches developer", () => {
    expect(names(filterModels(models, { ...all, search: "alibaba" }))).toEqual(["Qwen4 35B-A3B", "Qwen3.8 27B"]);
  });

  it("matches capabilities", () => {
    expect(names(filterModels(models, { ...all, search: "audio" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B"]);
  });

  it("matches a quant tag and keeps only that quant", () => {
    const r = filterModels(models, { ...all, search: "iq3" });
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B"]);
    expect(tags(r)).toEqual(["UD-IQ3_M"]);
  });

  it("requires every word to match", () => {
    expect(names(filterModels(models, { ...all, search: "google audio" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B"]);
    expect(filterModels(models, { ...all, search: "google coding" })).toEqual([]);
  });

  it("ignores surrounding whitespace", () => {
    expect(filterModels(models, { ...all, search: "   " })).toHaveLength(5);
  });
});

describe("ant CLI command", () => {
  it("builds the download command", () => {
    expect(antDownloadCommand(A, "Qwen3.8-27B-Q4_K_M.gguf")).toBe(`ant file download ${A} Qwen3.8-27B-Q4_K_M.gguf`);
  });

  it("lists one command per part for split quants", () => {
    const q = structuredClone(models[1].quants[0]);
    q.parts![0].address = A;
    q.parts![1].address = B;
    expect(antDownloadCommands(q).split("\n")).toEqual([
      `ant file download ${A} Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf`,
      `ant file download ${B} Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf`,
    ]);
  });
});

describe("availability and browser download URL", () => {
  it("is pending while the address is empty", () => {
    const q = models[2].quants[0];
    expect(isAvailable(q)).toBe(false);
    expect(browserDownloadUrl(quantFiles(q)[0])).toBeNull();
  });

  it("is pending for a split quant until every part has an address", () => {
    const q = structuredClone(models[1].quants[0]);
    q.parts![0].address = A;
    expect(isAvailable(q)).toBe(false);
    q.parts![1].address = B;
    expect(isAvailable(q)).toBe(true);
  });

  it("links to the download page relative to /ai/ once uploaded", () => {
    const q = structuredClone(models[2].quants[0]);
    q.address = A;
    expect(isAvailable(q)).toBe(true);
    const url = browserDownloadUrl(quantFiles(q)[0]);
    expect(url).toBe(`../d/?a=${A}&n=Qwen3.8-27B-Q4_K_M.gguf&s=17442399968`);
    const parsed = parseDownloadParams(url!.split("?")[1]);
    expect(parsed).toMatchObject({ ok: true, params: { address: A, name: "Qwen3.8-27B-Q4_K_M.gguf", size: 17442399968 } });
  });

  it("treats a malformed address as pending", () => {
    const q = structuredClone(models[2].quants[0]);
    q.address = "not-an-address";
    expect(isAvailable(q)).toBe(false);
    expect(browserDownloadUrl(quantFiles(q)[0])).toBeNull();
  });
});
