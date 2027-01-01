import { describe, expect, it, vi } from "vitest";
import catalogue from "../src/data/ai-models.json";
import {
  antDownloadCommand,
  antDownloadCommands,
  browserDownloadUrl,
  countPendingQuants,
  filterModels,
  hasPendingQuant,
  isAvailable,
  isPhoneCapable,
  quantFiles,
  detectVerifyOs,
  displayCapabilities,
  hfBlobUrl,
  memoryFitLabel,
  needsMmproj,
  runCommands,
  truncateHex,
  validateCatalogue,
  verifySha256Command,
  type AiModel,
  type ModelQuant,
} from "../src/lib/ai-models";
import { parseDownloadParams } from "../src/lib/params";

const models = catalogue as AiModel[];
const A = "711c7e20006ff3e0ac6c1f3063286a0c1a3e4c409642e8c526173fa60bb7078a";
const B = "0a8789eb0000000000000000000000000000000000000000000000000000abcd".slice(0, 64);

const clone = (): AiModel[] => structuredClone(models);
// The architecture, memory and search suites look at the whole catalogue, upcoming uploads included.
const all = { architecture: "all", memoryTier: "all", search: "", showPending: true } as const;
const liveOnly = { ...all, showPending: false } as const;

/** A split quant like the old 2-part Qwen4 upload, so multi-part support stays tested. */
const splitQuant = (): ModelQuant => ({
  tag: "UD-Q4_K_M",
  filename: "Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf",
  sizeBytes: 35184587040,
  quantSourceUrl: "https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/main/UD-Q4_K_M",
  memoryTierGb: 48,
  minGpuVramGb: 48,
  minUnifiedRamGb: 64,
  memoryNote: "Download both parts and keep them in the same folder.",
  parts: [
    { filename: "Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf", sizeBytes: 23664328800, address: "", sha256: "" },
    { filename: "Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf", sizeBytes: 11520258240, address: "", sha256: "" },
  ],
  uploadedBy: "",
  uploadedAt: "",
});
const withSplitQuant = (): AiModel[] => {
  const c = clone();
  c[1].quants = [splitQuant()];
  return c;
};
const names = (r: { model: AiModel }[]) => r.map((m) => m.model.name);
const tags = (r: { quants: ModelQuant[] }[]) => r.flatMap((m) => m.quants.map((q) => q.tag));

describe("ai-models.json schema", () => {
  it("is valid", () => {
    expect(validateCatalogue(catalogue)).toEqual([]);
  });

  it("has the 9-model, 10-file catalogue, with the 4 phone models last", () => {
    expect(models.map((m) => m.name)).toEqual([
      "Muse Glimmer 1.5 30B",
      "Qwen4 35B-A3B",
      "Qwen3.8 27B",
      "Gemma 4 12B",
      "Gemma 4 E4B",
      "Qwen3.5 2B",
      "Gemma 4 E2B",
      "Qwen3.5 4B",
      "Nanbeige4.3 3B",
    ]);
    expect(models.flatMap((m) => m.quants)).toHaveLength(10);
    expect(models.filter((m) => m.architecture === "moe").map((m) => m.name)).toEqual(["Qwen4 35B-A3B"]);
  });

  it("makes every catalogue quant available, including Qwen4 35B-A3B", () => {
    const live = {
      "gemma-4-E4B-it-Q4_K_M.gguf": {
        address: "08d13bbb7b176d0a983035f856a18f5479e79cdc8d850ebe7a0be968c006c7c9",
        sha256: "85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87",
        uploadedAt: "2026-12-27",
      },
      "gemma-4-12B-it-Q4_K_M.gguf": {
        address: "946b36856732b42ffd704da27ed3f177a32dcac37a8dd049a732438e7126467b",
        sha256: "3962624dcd25b947d889dc9ae1bf275b61db6cd4dbe694057f34fffef1671509",
        uploadedAt: "2026-12-28",
      },
      "Qwen3.5-2B-Q4_K_M.gguf": {
        address: "59b1644da19516a5654e1e9960fc3d9c9b9b26bcf17d612dbf087c0018f8e5b1",
        sha256: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
        uploadedAt: "2026-12-28",
      },
      "gemma-4-E2B-it-qat-UD-Q4_K_XL.gguf": {
        address: "4748246ba2634ea36f0a5523dd152126d0a30e7138e07e2165ea712547d9b7d2",
        sha256: "e531007218dfab990486a5de7676a6932d6ea8dea233d1f698d7c21cf8a16889",
        uploadedAt: "2026-12-28",
      },
      "Qwen3.5-4B-Q4_K_M.gguf": {
        address: "64832827c216ff0949fb42ec0a7f5e75b029be5a5e5fa177131f7ba6becfb001",
        sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        uploadedAt: "2026-12-28",
      },
      "Muse-Glimmer-1.5-30B-UD-IQ3_M.gguf": {
        address: "80760818b23d0ab3164a65b22f3c7a7f64811db724913a2250a1eb6fd218744f",
        sha256: "35f3b01dde6e168d973ce8af4b6a7495acd92c4d05eb116af53f991168e71595",
        uploadedAt: "2026-12-29",
      },
      "Muse-Glimmer-1.5-30B-UD-Q4_K_XL.gguf": {
        address: "f46a22745371c6d771aaf773e1d590c2ef5b766b92833e3fb46d637fd0a2c096",
        sha256: "638bff03d01a73b9a6efb869f8044e629f42664e947d1fc41956cdc192d584fa",
        uploadedAt: "2026-12-29",
      },
      "Qwen3.8-27B-Q4_K_M.gguf": {
        address: "dbf2f585982f4ce4586070c282cf72ef77c23b0466e8e7515879676ba4e1c4c2",
        sha256: "880a52af8317974f7b4b064a6bc29ff49e188b91aa218e08eea3078b6b1cc673",
        uploadedAt: "2026-12-29",
      },
      "Qwen4-35B-A3B-Q4_K_M.gguf": {
        address: "75db68202066166c02aac28a1f5b27f9a9bb746280d2294193b52e8cd1837768",
        sha256: "f471cd0986419792f35f7f8459f710490375c91eec7960a3a72bbde8fd50b88b",
        uploadedAt: "2026-12-30",
      },
      "Nanbeige4.3-3B-Q4_K_M.gguf": {
        address: "4a3a56741ffc6a14ffbce6cfcde4c3841fdd806ddda2a1f784a05be81e11ed9c",
        sha256: "13e6af49c47760a4f05cb438ca6d0828ff351f937e9f3fd78ae87a54b23c67d8",
        uploadedAt: "2027-01-01",
      },
    } as const;
    for (const q of models.flatMap((m) => m.quants)) {
      const expected = live[q.filename as keyof typeof live];
      if (expected) {
        expect(isAvailable(q)).toBe(true);
        expect(q.address).toBe(expected.address);
        expect(q.sha256).toBe(expected.sha256);
        expect(q.uploadedBy).toBe("DavidMc0");
        expect(q.uploadedAt).toBe(expected.uploadedAt);
      } else {
        expect(isAvailable(q)).toBe(false);
      }
    }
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
    badTier[2].quants[0].memoryTierGb = 10;
    expect(validateCatalogue(badTier).some((e) => e.includes("memoryTierGb"))).toBe(true);

    const badParts = withSplitQuant();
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
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B", "Qwen3.8 27B", "Gemma 4 12B", "Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
    expect(tags(r)).toHaveLength(9);
  });

  it("shows everything for all", () => {
    expect(filterModels(models, all)).toHaveLength(9);
  });
});

describe("memory tier filter", () => {
  it("8 GB shows Gemma 4 E4B and the phone-sized models", () => {
    expect(names(filterModels(models, { ...all, memoryTier: 8 }))).toEqual(["Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
  });

  it("16 GB adds the 12B model and the smaller Glimmer quant", () => {
    const r = filterModels(models, { ...all, memoryTier: 16 });
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B", "Gemma 4 12B", "Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
    expect(tags(r)).toEqual(["UD-IQ3_M", "Q4_K_M", "Q4_K_M", "Q4_K_M", "UD-Q4_K_XL", "Q4_K_M", "Q4_K_M"]);
  });

  it("24–32 GB adds the 24 GB quants but not the 48 GB MoE", () => {
    const r = filterModels(models, { ...all, memoryTier: 24 });
    expect(names(r)).not.toContain("Qwen4 35B-A3B");
    expect(tags(r)).toHaveLength(9);
  });

  it("48–64 GB shows every file", () => {
    expect(tags(filterModels(models, { ...all, memoryTier: 48 }))).toHaveLength(10);
  });

  it("combines with the architecture filter", () => {
    expect(filterModels(models, { ...all, architecture: "moe", memoryTier: 24 })).toEqual([]);
    expect(names(filterModels(models, { ...all, architecture: "moe", memoryTier: 48 }))).toEqual(["Qwen4 35B-A3B"]);
  });
});

describe("search filter", () => {
  it("matches model name, case-insensitively", () => {
    expect(names(filterModels(models, { ...all, search: "gemma" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B", "Gemma 4 E2B"]);
  });

  it("matches developer", () => {
    expect(names(filterModels(models, { ...all, search: "alibaba" }))).toEqual(["Qwen4 35B-A3B", "Qwen3.8 27B", "Qwen3.5 2B", "Qwen3.5 4B"]);
  });

  it("matches capabilities", () => {
    expect(names(filterModels(models, { ...all, search: "audio" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B", "Gemma 4 E2B"]);
  });

  it("matches a quant tag and keeps only that quant", () => {
    const r = filterModels(models, { ...all, search: "iq3" });
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B"]);
    expect(tags(r)).toEqual(["UD-IQ3_M"]);
  });

  it("requires every word to match", () => {
    expect(names(filterModels(models, { ...all, search: "google audio" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B", "Gemma 4 E2B"]);
    expect(filterModels(models, { ...all, search: "google coding" })).toEqual([]);
  });

  it("ignores surrounding whitespace", () => {
    expect(filterModels(models, { ...all, search: "   " })).toHaveLength(9);
  });
});

describe("ant CLI command", () => {
  it("builds the download command", () => {
    expect(antDownloadCommand(A, "Qwen3.8-27B-Q4_K_M.gguf")).toBe(`ant file download ${A} -o Qwen3.8-27B-Q4_K_M.gguf`);
  });

  it("lists one command per part for split quants", () => {
    const q = splitQuant();
    q.parts![0].address = A;
    q.parts![1].address = B;
    expect(antDownloadCommands(q).split("\n")).toEqual([
      `ant file download ${A} -o Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf`,
      `ant file download ${B} -o Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf`,
    ]);
  });
});

describe("availability and browser download URL", () => {
  it("is pending while the address is empty", () => {
    const q = structuredClone(models[1].quants[0]);
    q.address = "";
    expect(isAvailable(q)).toBe(false);
    expect(browserDownloadUrl(quantFiles(q)[0])).toBeNull();
  });

  it("is pending for a split quant until every part has an address", () => {
    const q = splitQuant();
    expect(validateCatalogue(withSplitQuant())).toEqual([]);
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

describe("Best for summaries and anchors", () => {
  it("gives every model a one-line summary", () => {
    for (const m of models) {
      expect(m.summary, m.id).toBeTruthy();
      expect(m.summary!.trim()).toBe(m.summary);
      expect(m.summary).not.toMatch(/\n/);
      expect(m.summary!.length).toBeLessThanOrEqual(160);
    }
  });

  it("uses ids that work as URL anchors, and never collide with the heading ids", () => {
    const ids = models.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z][A-Za-z0-9._-]*$/);
      expect(ids).not.toContain(`model-${id}`);
    }
  });

  it("rejects an empty summary", () => {
    const bad = clone() as (AiModel & { summary?: string })[];
    bad[0].summary = "  ";
    expect(validateCatalogue(bad).some((e) => e.includes("summary must be a non-empty string"))).toBe(true);
  });
});

describe("Qwen4 35B-A3B single-file quant", () => {
  const qwen4 = models.find((m) => m.id === "qwen4-35b-a3b")!;

  it("uses LM Studio's single-file Q4_K_M instead of the 2-part Unsloth upload", () => {
    expect(qwen4.quants).toHaveLength(1);
    const q = qwen4.quants[0];
    expect(q.tag).toBe("Q4_K_M");
    expect(q.filename).toBe("Qwen4-35B-A3B-Q4_K_M.gguf");
    expect(q.sizeBytes).toBe(36078191840);
    expect(q.quantSourceUrl).toBe("https://huggingface.co/lmstudio-community/Qwen4-35B-A3B-GGUF");
    expect(q.parts).toBeUndefined();
    expect(q.address).toBe("75db68202066166c02aac28a1f5b27f9a9bb746280d2294193b52e8cd1837768");
    expect(q.sha256).toBe("f471cd0986419792f35f7f8459f710490375c91eec7960a3a72bbde8fd50b88b");
    expect(q.uploadedBy).toBe("DavidMc0");
    expect(q.uploadedAt).toBe("2026-12-30");
    expect(q.memoryNote).not.toMatch(/both parts/i);
    expect(quantFiles(q)).toHaveLength(1);
    expect(validateCatalogue(catalogue)).toEqual([]);
  });
});

describe("hiding upcoming (upload pending) models", () => {
  it("leaves pending quants out by default and keeps only live ones", () => {
    const r = filterModels(models, liveOnly);
    expect(names(r)).toEqual(["Muse Glimmer 1.5 30B", "Qwen4 35B-A3B", "Qwen3.8 27B", "Gemma 4 12B", "Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
    expect(r.flatMap((m) => m.quants).every(isAvailable)).toBe(true);
  });

  it("includes pending quants when showPending is on", () => {
    expect(filterModels(models, all)).toHaveLength(9);
    expect(tags(filterModels(models, all))).toHaveLength(10);
  });

  it("combines with the other filters", () => {
    expect(names(filterModels(models, { ...liveOnly, search: "gemma" }))).toEqual(["Gemma 4 12B", "Gemma 4 E4B", "Gemma 4 E2B"]);
    expect(names(filterModels(models, { ...liveOnly, architecture: "moe" }))).toEqual(["Qwen4 35B-A3B"]);
    expect(names(filterModels(models, { ...all, architecture: "moe" }))).toEqual(["Qwen4 35B-A3B"]);
  });

  it("hides a split quant until every part is uploaded, and drops a model with no visible quants", () => {
    const c = withSplitQuant();
    c[1].quants[0].parts![0].address = A;
    expect(names(filterModels(c, liveOnly))).toEqual(["Muse Glimmer 1.5 30B", "Qwen3.8 27B", "Gemma 4 12B", "Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
    c[1].quants[0].parts![1].address = B;
    expect(names(filterModels(c, liveOnly))).toEqual(["Muse Glimmer 1.5 30B", "Qwen4 35B-A3B", "Qwen3.8 27B", "Gemma 4 12B", "Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
  });

  it("keeps a model's live quants while hiding its pending ones", () => {
    const c = clone();
    const muse = c.find((m) => m.id === "muse-glimmer-1.5-30b")!;
    // Start from both quants pending, then upload only the first one.
    for (const q of muse.quants) {
      q.address = "";
      q.sha256 = "";
    }
    muse.quants[0].address = A;
    const r = filterModels(c, liveOnly).find((m) => m.model.id === muse.id)!;
    expect(r.quants.map((q) => q.tag)).toEqual([muse.quants[0].tag]);
  });

  it("counts upcoming models and quants", () => {
    expect(models.filter(hasPendingQuant).map((m) => m.id)).toEqual([]);
    expect(countPendingQuants(models)).toBe(0);
    const done = clone();
    for (const q of done.flatMap((m) => m.quants)) if (!q.parts) q.address = A;
    expect(done.filter(hasPendingQuant)).toEqual([]);
    expect(countPendingQuants(done)).toBe(0);
  });
});

describe("phone models and the Phone filter", () => {
  const phone = { ...all, memoryTier: "phone" } as const;
  const byId = (id: string) => models.find((m) => m.id === id)!;

  it("lists the 3 verified phone GGUFs with Apache 2.0 licences", () => {
    const expected = [
      { id: "qwen3.5-2b", filename: "Qwen3.5-2B-Q4_K_M.gguf", sizeBytes: 1280835840, source: "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF", tier: 4, phoneRam: 4 },
      { id: "gemma-4-e2b", filename: "gemma-4-E2B-it-qat-UD-Q4_K_XL.gguf", sizeBytes: 2620370976, source: "https://huggingface.co/unsloth/gemma-4-E2B-it-qat-GGUF", tier: 8, phoneRam: 6 },
      { id: "qwen3.5-4b", filename: "Qwen3.5-4B-Q4_K_M.gguf", sizeBytes: 2740937888, source: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF", tier: 8, phoneRam: 8 },
    ];
    for (const e of expected) {
      const m = byId(e.id);
      expect(m.architecture).toBe("dense");
      expect(m.license).toBe("Apache 2.0");
      expect(m.licenseUrl).toBe("https://www.apache.org/licenses/LICENSE-2.0");
      expect(m.summary).toBeTruthy();
      expect(m.quants).toHaveLength(1);
      const q = m.quants[0];
      expect(q.filename).toBe(e.filename);
      expect(q.sizeBytes).toBe(e.sizeBytes);
      expect(q.quantSourceUrl).toBe(e.source);
      expect(q.memoryTierGb).toBe(e.tier);
      expect(q.phoneMinRamGb).toBe(e.phoneRam);
      expect(q.minGpuVramGb).toBeGreaterThan(0);
      expect(q.minUnifiedRamGb).toBeGreaterThan(0);
      expect(q.memoryNote).toMatch(/phone/i);
      expect(q.memoryNote).toMatch(/laptop or PC/);
      if (e.id === "qwen3.5-2b") {
        expect(q.address).toBe("59b1644da19516a5654e1e9960fc3d9c9b9b26bcf17d612dbf087c0018f8e5b1");
        expect(q.sha256).toBe("aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223");
        expect(isAvailable(q)).toBe(true);
      } else if (e.id === "gemma-4-e2b") {
        expect(q.address).toBe("4748246ba2634ea36f0a5523dd152126d0a30e7138e07e2165ea712547d9b7d2");
        expect(q.sha256).toBe("e531007218dfab990486a5de7676a6932d6ea8dea233d1f698d7c21cf8a16889");
        expect(isAvailable(q)).toBe(true);
      } else if (e.id === "qwen3.5-4b") {
        expect(q.address).toBe("64832827c216ff0949fb42ec0a7f5e75b029be5a5e5fa177131f7ba6becfb001");
        expect(q.sha256).toBe("00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4");
        expect(isAvailable(q)).toBe(true);
      } else {
        expect(q.address).toBe("");
        expect(q.sha256).toBe("");
        expect(isAvailable(q)).toBe(false);
      }
    }
    expect(validateCatalogue(catalogue)).toEqual([]);
  });

  it("marks the live Gemma 4 E4B as phone-capable on 12 GB+ phones", () => {
    const q = byId("gemma-4-e4b").quants[0];
    expect(q.phoneMinRamGb).toBe(12);
    expect(q.memoryNote).toContain("It also fits 12–16 GB flagship phones.");
    expect(isPhoneCapable(q)).toBe(true);
  });

  it("only marks phone-capable quants", () => {
    const capable = models.filter((m) => m.quants.some(isPhoneCapable)).map((m) => m.id);
    expect(capable).toEqual(["gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
  });

  it("Phone shows every phone-capable quant once upcoming models are included", () => {
    expect(names(filterModels(models, phone))).toEqual(["Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
  });

  it("Phone shows the live Gemma 4 E4B, Qwen3.5 2B, Gemma 4 E2B and Qwen3.5 4B by default", () => {
    expect(names(filterModels(models, { ...phone, showPending: false }))).toEqual(["Gemma 4 E4B", "Qwen3.5 2B", "Gemma 4 E2B", "Qwen3.5 4B", "Nanbeige4.3 3B"]);
  });

  it("Phone combines with architecture and search", () => {
    expect(filterModels(models, { ...phone, architecture: "moe" })).toEqual([]);
    expect(names(filterModels(models, { ...phone, architecture: "dense" }))).toHaveLength(5);
    expect(names(filterModels(models, { ...phone, search: "qwen" }))).toEqual(["Qwen3.5 2B", "Qwen3.5 4B"]);
  });

  it("rejects a phoneMinRamGb that isn't a positive integer", () => {
    for (const bad of [0, -4, 4.5, "4"]) {
      const c = clone() as unknown as { quants: Record<string, unknown>[] }[];
      c[5].quants[0].phoneMinRamGb = bad;
      expect(validateCatalogue(c).some((e) => e.includes("phoneMinRamGb must be a positive integer"))).toBe(true);
    }
  });
});

describe("/ai/ page rendering", () => {
  async function loadPage(hash = ""): Promise<void> {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(`${process.cwd()}/ai/index.html`, "utf8");
    document.documentElement.innerHTML = html.replace(/^.*?<html[^>]*>|\s*<\/html>\s*$/gs, "");
    window.history.replaceState(null, "", `/ai/${hash}`);
    // jsdom has no matchMedia, which the theme toggle reads on load.
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    vi.resetModules();
    await import("../src/ai");
  }

  const cardIds = () => [...document.querySelectorAll<HTMLElement>("#ai-list > article.ai-model")].map((c) => c.id);
  const toggle = () => document.querySelector<HTMLInputElement>("#show-pending")!;
  function setToggle(on: boolean): void {
    const t = toggle();
    t.checked = on;
    t.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("shows every model by default and hides the upcoming-models toggle once none are pending", async () => {
    await loadPage();
    expect(cardIds()).toEqual(["muse-glimmer-1.5-30b", "qwen4-35b-a3b", "qwen3.8-27b", "gemma-4-12b", "gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
    expect(document.querySelectorAll(".ai-badge-warn")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("Upload pending");
    const wrap = document.querySelector<HTMLElement>("#pending-toggle-wrap")!;
    expect(wrap.hidden).toBe(true);
    expect(toggle().checked).toBe(false);
    expect(document.querySelector("#ai-count")!.textContent).toBe("9 models · 10 files");
  });

  it("reveals the upcoming models when the toggle is checked, and hides them again when unchecked", async () => {
    await loadPage();
    setToggle(true);
    expect(cardIds()).toEqual(models.map((m) => m.id));
    expect(document.querySelectorAll(".ai-badge-warn")).toHaveLength(0);
    expect(document.querySelector("#ai-count")!.textContent).toBe("9 models · 10 files");

    setToggle(false);
    expect(cardIds()).toEqual(["muse-glimmer-1.5-30b", "qwen4-35b-a3b", "qwen3.8-27b", "gemma-4-12b", "gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
    expect(document.querySelector("#ai-count")!.textContent).toBe("9 models · 10 files");
  });

  it("keeps the other filters working while upcoming models are shown or hidden", async () => {
    await loadPage();
    const search = document.querySelector<HTMLInputElement>("#ai-search")!;
    search.value = "qwen";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(cardIds()).toEqual(["qwen4-35b-a3b", "qwen3.8-27b", "qwen3.5-2b", "qwen3.5-4b"]);
    expect(document.querySelector<HTMLElement>("#ai-empty")!.hidden).toBe(true);
    expect(document.querySelector("#ai-count")!.textContent).toBe("Showing 4 of 9 models · 4 of 10 files");

    setToggle(true);
    expect(cardIds()).toEqual(["qwen4-35b-a3b", "qwen3.8-27b", "qwen3.5-2b", "qwen3.5-4b"]);
    expect(document.querySelector<HTMLElement>("#ai-empty")!.hidden).toBe(true);
  });

  it("counts only live models when the filters leave out every upcoming one", async () => {
    await loadPage();
    const eight = document.querySelector<HTMLInputElement>('#mem-filter input[value="8"]')!;
    eight.checked = true;
    eight.dispatchEvent(new Event("change", { bubbles: true }));
    expect(cardIds()).toEqual(["gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
    // Qwen3.5 4B fits in 8 GB and is now live, so nothing upcoming is hidden here.
    expect(document.querySelector("#ai-count")!.textContent).toBe("Showing 5 of 9 models · 5 of 10 files");
  });

  it("opens a direct link to a now-live model without revealing upcoming models, and stays error-free", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await loadPage("#qwen4-35b-a3b");
    expect(cardIds()).toContain("qwen4-35b-a3b");
    expect(toggle().checked).toBe(false);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect((scroll.mock.instances[0] as Element).id).toBe("qwen4-35b-a3b");

    // Following another pending link later, and an unknown hash, stay error-free.
    window.location.hash = "#muse-glimmer-1.5-30b";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect((scroll.mock.instances.at(-1) as Element).id).toBe("muse-glimmer-1.5-30b");
    window.location.hash = "#no-such-model";
    expect(() => window.dispatchEvent(new HashChangeEvent("hashchange"))).not.toThrow();
  });

  it("renders each model as an article with its id, a # link and its Best for line", async () => {
    await loadPage();
    setToggle(true);
    const cards = [...document.querySelectorAll<HTMLElement>("#ai-list > article.ai-model")];
    expect(cards.map((c) => c.id)).toEqual(models.map((m) => m.id));
    for (const [i, card] of cards.entries()) {
      const link = card.querySelector<HTMLAnchorElement>("a.ai-anchor");
      expect(link?.getAttribute("href")).toBe(`#${models[i].id}`);
      expect(link?.getAttribute("aria-label")).toBe(`Link to ${models[i].name}`);
      const summary = card.querySelector(".ai-summary");
      expect(summary?.textContent).toBe(`Best for: ${models[i].summary}`);
      // The summary sits directly under the badges.
      expect(summary?.previousElementSibling?.classList.contains("ai-badges")).toBe(true);
    }
    // Heading ids stay unique and distinct from card ids.
    const allIds = [...document.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it("scrolls to the model named in the URL hash once the cards exist", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await loadPage("#qwen3.8-27b");
    expect(scroll).toHaveBeenCalledTimes(1);
    expect((scroll.mock.instances[0] as Element).id).toBe("qwen3.8-27b");
  });

  it("explains why to download here, and shows working ant 0.3.13 commands in the guide", async () => {
    await loadPage();
    const lede = document.querySelector(".ai-lede")!.textContent!;
    expect(lede).toMatch(/permanent mirror on the Autonomi network/);
    expect(lede).toMatch(/no account or rate limits/);
    expect(lede).toMatch(/SHA-256 verified against the official Hugging Face weights/);

    const guide = [...document.querySelectorAll("details.ai-details")].find((d) => d.textContent!.includes("How to download"))!;
    const hrefs = [...guide.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://docs.autonomi.com/developers/cli/use-the-cli");
    expect(hrefs).toContain("https://autonomi.com");
    expect(guide.textContent).toContain("You don't need a wallet, ANT tokens, or a running node to download.");
    const commands = [...guide.querySelectorAll("pre code")].map((c) => c.textContent!).filter((c) => c.startsWith("ant file download"));
    expect(commands).toEqual([
      "ant file download 52af8a181c6171f8e12896ca734cdf60839c3b324dfbeadf857226dfc7cb453b -o Welcome.md",
      "ant file download <address> -o <filename>",
    ]);
  });

  it("links each card's licence to the official licence text, and Muse Glimmer's usage policy", async () => {
    const apache = "https://www.apache.org/licenses/LICENSE-2.0";
    const policy = "https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B/blob/main/USAGE_POLICY.md";
    for (const m of models) {
      expect(m.licenseUrl).toBe(apache);
      expect(m.licenseUrl.startsWith("https://")).toBe(true);
      if (m.id === "muse-glimmer-1.5-30b") expect(m.usagePolicyUrl).toBe(policy);
      else expect(m.usagePolicyUrl).toBeUndefined();
    }

    await loadPage();
    setToggle(true);
    const cards = [...document.querySelectorAll<HTMLElement>("#ai-list > article.ai-model")];
    expect(cards).toHaveLength(models.length);
    for (const [i, card] of cards.entries()) {
      const m = models[i];
      const links = [...card.querySelectorAll<HTMLAnchorElement>(".ai-badges a.ai-license-link")];
      const muse = m.id === "muse-glimmer-1.5-30b";
      expect(links.map((a) => a.textContent)).toEqual(muse ? ["Apache 2.0", "usage policy"] : ["Apache 2.0"]);
      expect(links.map((a) => a.getAttribute("href"))).toEqual(muse ? [apache, policy] : [apache]);
      for (const a of links) {
        expect(a.getAttribute("href")!.startsWith("https://")).toBe(true);
        expect(a.getAttribute("target")).toBe("_blank");
        expect(a.getAttribute("rel")).toBe("noopener");
      }
      expect(links[0].parentElement!.textContent).toBe(m.license);
    }
  });

  it("rejects licence links that aren't https://", () => {
    const bad = clone();
    bad[0].licenseUrl = "http://www.apache.org/licenses/LICENSE-2.0";
    expect(validateCatalogue(bad).some((e) => e.includes("licenseUrl must be an https:// URL"))).toBe(true);

    const missing = clone() as Partial<AiModel>[];
    delete missing[1].licenseUrl;
    expect(validateCatalogue(missing).some((e) => e.includes("licenseUrl must be a non-empty string"))).toBe(true);

    const badPolicy = clone();
    badPolicy[0].usagePolicyUrl = "javascript:alert(1)";
    expect(validateCatalogue(badPolicy).some((e) => e.includes("usagePolicyUrl must be an https:// URL"))).toBe(true);
  });

  describe("Phone filter on the page", () => {
    const memOptions = () => [...document.querySelectorAll<HTMLInputElement>("#mem-filter input")].map((i) => [i.value, i.parentElement!.textContent!.trim()]);
    function pickMemory(value: string): void {
      const input = document.querySelector<HTMLInputElement>(`#mem-filter input[value="${value}"]`)!;
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const phonePills = (card: Element) => [...card.querySelectorAll(".ai-mem-pill-phone")].map((p) => p.textContent);

    it("puts Phone right after All and includes the 12 GB tier", async () => {
      await loadPage();
      expect(memOptions()).toEqual([
        ["all", "All"],
        ["phone", "Phone"],
        ["8", "8 GB"],
        ["12", "12 GB"],
        ["16", "16 GB"],
        ["24", "24–32 GB"],
        ["48", "48–64 GB"],
      ]);
      expect(document.querySelector("#mem-help")!.textContent).toContain("On iPhone or Android, pick Phone.");
    });

    it("shows the live phone models, phone RAM pills, and contextual phone notice when Phone is picked", async () => {
      await loadPage();
      expect(document.querySelector<HTMLElement>("#phone-notice")!.hidden).toBe(true);
      pickMemory("phone");
      expect(document.querySelector<HTMLElement>("#phone-notice")!.hidden).toBe(false);
      expect(cardIds()).toEqual(["gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
      const card = document.querySelector("#gemma-4-e4b")!;
      expect(phonePills(card)).toEqual(["Phone12 GB+ RAM"]);
      const stats = [...card.querySelectorAll(".ai-mem-pills .ai-mem-pill")].map((s) => s.textContent);
      expect(stats).toEqual(["GPU VRAM8 GB+", "Unified RAM8 GB+", "Phone12 GB+ RAM"]);

      pickMemory("all");
      expect(document.querySelector<HTMLElement>("#phone-notice")!.hidden).toBe(true);
      expect(cardIds()).toEqual(["muse-glimmer-1.5-30b", "qwen4-35b-a3b", "qwen3.8-27b", "gemma-4-12b", "gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
    });

    it("shows all 5 phone-capable models with their phone RAM pills when upcoming models are shown", async () => {
      await loadPage();
      setToggle(true);
      pickMemory("phone");
      expect(cardIds()).toEqual(["gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
      const pills = cardIds().map((id) => phonePills(document.getElementById(id)!));
      expect(pills).toEqual([["Phone12 GB+ RAM"], ["Phone4 GB+ RAM"], ["Phone6 GB+ RAM"], ["Phone8 GB+ RAM"], ["Phone8 GB+ RAM"]]);
      pickMemory("all");
      expect(phonePills(document.getElementById("qwen4-35b-a3b")!)).toEqual([]);
      expect(document.querySelectorAll(".ai-mem-pill-phone")).toHaveLength(5);
    });

    it("tells phone visitors about the 1 GB browser download limit and how to run a model on a phone", async () => {
      await loadPage();
      const phoneNotice = document.querySelector("#phone-notice")!.textContent!;
      expect(phoneNotice).toContain("1 GB");
      expect(phoneNotice).toContain("PocketPal AI");

      const memory = [...document.querySelectorAll("details.ai-details")].find((d) => d.textContent!.includes("Memory guide"))!;
      const phoneBullet = [...memory.querySelectorAll("li")].find((li) => li.textContent!.startsWith("Phones (iPhone & Android):"))!;
      expect(phoneBullet.textContent).toContain("4–6 GB phones");
      expect(phoneBullet.textContent).toContain("12–16 GB flagships");

      const guide = [...document.querySelectorAll("details.ai-details")].find((d) => d.textContent!.includes("How to download"))!;
      expect(guide.textContent).toContain("Firefox, Safari and phone browsers hold the whole file in memory, so they can only download files up to 1 GB.");
      expect(guide.textContent).toContain("PocketPal AI");
    });
  });

  describe("redesign features (12 GB tier, use-case chips, sort, quant tabs, verify cmd, empty state)", () => {
    it("12 GB tier includes Gemma 4 12B with accurate GPU VRAM fit badge", async () => {
      await loadPage();
      const twelve = document.querySelector<HTMLInputElement>('#mem-filter input[value="12"]')!;
      twelve.checked = true;
      twelve.dispatchEvent(new Event("change", { bubbles: true }));
      expect(cardIds()).toEqual(["gemma-4-12b", "gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b", "nanbeige4.3-3b"]);
      const gemma12 = document.querySelector("#gemma-4-12b .ai-badge-fit")!;
      expect(gemma12.textContent).toBe("✓ Fits 12 GB GPU VRAM");
    });

    it("use-case Vision chip matches both Qwen vision and Gemma image models", async () => {
      await loadPage();
      const visionChip = document.querySelector<HTMLButtonElement>('#use-filter button[data-cap="vision"]')!;
      visionChip.click();
      expect(cardIds()).toEqual(["qwen4-35b-a3b", "qwen3.8-27b", "gemma-4-12b", "gemma-4-e4b", "qwen3.5-2b", "gemma-4-e2b", "qwen3.5-4b"]);
      expect(visionChip.getAttribute("aria-pressed")).toBe("true");
    });

    it("switches Muse Glimmer quants via tabs and keyboard arrows", async () => {
      await loadPage();
      const card = () => document.getElementById("muse-glimmer-1.5-30b")!;
      const tabs = () => [...card().querySelectorAll<HTMLButtonElement>(".ai-quant-tab")];
      expect(tabs()).toHaveLength(2);
      expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
      expect(card().querySelector(".ai-quant-tag")!.textContent).toBe("UD-Q4_K_XL");

      tabs()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
      expect(card().querySelector(".ai-quant-tag")!.textContent).toBe("UD-IQ3_M");
    });

    it("sorts models by smallest first", async () => {
      await loadPage();
      const sort = document.querySelector<HTMLSelectElement>("#ai-sort")!;
      sort.value = "smallest";
      sort.dispatchEvent(new Event("change", { bubbles: true }));
      expect(cardIds()[0]).toBe("qwen3.5-2b");
      expect(cardIds().at(-1)).toBe("qwen4-35b-a3b");
    });

    it("shows the live Mixture-of-Experts model when the MoE filter is selected", async () => {
      await loadPage();
      const moe = document.querySelector<HTMLInputElement>('#arch-filter input[value="moe"]')!;
      moe.checked = true;
      moe.dispatchEvent(new Event("change", { bubbles: true }));
      expect(cardIds()).toEqual(["qwen4-35b-a3b"]);
      expect(document.querySelector<HTMLElement>("#ai-empty")!.hidden).toBe(true);
    });
  });
});

describe("redesign helper functions", () => {
  it("deduplicates capability badges and normalizes image -> vision", () => {
    expect(displayCapabilities(["phone", "lightweight", "multimodal", "text", "image", "audio"])).toEqual([
      "phone",
      "lightweight",
      "vision",
      "audio",
    ]);
    expect(displayCapabilities(["coding", "agents", "reasoning"])).toEqual(["coding", "agents", "reasoning"]);
  });

  it("computes accurate memoryFitLabel for VRAM vs Unified RAM", () => {
    const gemma12 = models.find((m) => m.id === "gemma-4-12b")!.quants[0];
    expect(memoryFitLabel(gemma12, 12)).toBe("Fits 12 GB GPU VRAM");
    expect(memoryFitLabel(gemma12, 16)).toBe("Fits 16 GB VRAM & RAM");
    const glimmerQ4 = models.find((m) => m.id === "muse-glimmer-1.5-30b")!.quants[0];
    expect(memoryFitLabel(glimmerQ4, 24)).toBe("Fits 24 GB VRAM & 32 GB Unified");
  });

  it("builds OS-specific SHA-256 verification commands", () => {
    const sha = "a".repeat(64);
    expect(verifySha256Command(sha, "model.gguf", "macos")).toBe(`echo "${sha}  model.gguf" | shasum -a 256 -c -`);
    expect(verifySha256Command(sha, "model.gguf", "linux")).toBe(`echo "${sha}  model.gguf" | sha256sum -c -`);
    expect(verifySha256Command(sha, "model.gguf", "windows")).toBe(`(Get-FileHash "model.gguf" -Algorithm SHA256).Hash -eq "${"A".repeat(64)}"`);
    expect(detectVerifyOs("Mozilla/5.0 (Windows NT 10.0)")).toBe("windows");
    expect(detectVerifyOs("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(detectVerifyOs("Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe("macos");
  });

  it("truncates 64-char hex strings and derives direct HF blob URLs", () => {
    expect(truncateHex("f46a2274" + "0".repeat(48) + "0a2c0960")).toBe("f46a2274…0a2c0960");
    const q = models[0].quants[0];
    expect(hfBlobUrl(q)).toBe("https://huggingface.co/unsloth/Muse-Glimmer-1.5-30B-GGUF/blob/main/Muse-Glimmer-1.5-30B-UD-Q4_K_XL.gguf");
    expect(hfBlobUrl(splitQuant())).toBe("https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/main/UD-Q4_K_M");
  });

  it("detects multimodal mmproj requirement and builds pre-filled run commands", () => {
    expect(needsMmproj(models.find((m) => m.id === "muse-glimmer-1.5-30b")!)).toBe(false);
    expect(needsMmproj(models.find((m) => m.id === "gemma-4-12b")!)).toBe(true);
    const cmds = runCommands(models[0], models[0].quants[0]);
    expect(cmds.llamaServer).toBe("llama-server -m Muse-Glimmer-1.5-30B-UD-Q4_K_XL.gguf --port 8080");
    expect(cmds.ollama).toContain("ollama create muse-glimmer-1.5-30b -f Modelfile");
  });
});
