import { describe, expect, it, vi } from "vitest";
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

  it("makes Gemma 4 E4B available while the other uploads are pending", () => {
    for (const q of models.flatMap((m) => m.quants)) {
      if (q.filename === "gemma-4-E4B-it-Q4_K_M.gguf") {
        expect(isAvailable(q)).toBe(true);
        expect(q.address).toBe("08d13bbb7b176d0a983035f856a18f5479e79cdc8d850ebe7a0be968c006c7c9");
        expect(q.sha256).toBe("85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87");
        expect(q.uploadedBy).toBe("DavidMc0");
        expect(q.uploadedAt).toBe("2026-12-27");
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
    expect(antDownloadCommand(A, "Qwen3.8-27B-Q4_K_M.gguf")).toBe(`ant file download ${A} -o Qwen3.8-27B-Q4_K_M.gguf`);
  });

  it("lists one command per part for split quants", () => {
    const q = structuredClone(models[1].quants[0]);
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

  it("renders each model as an article with its id, a # link and its Best for line", async () => {
    await loadPage();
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
});
