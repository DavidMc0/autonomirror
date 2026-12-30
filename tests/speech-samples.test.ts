import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADDRESS_RE } from "../src/lib/address";
import { SPEECH_SAMPLES } from "../src/lib/speech-config";
import { renderSpeechSamples } from "../src/lib/speech-samples";

describe("speech samples", () => {
  let container: HTMLElement, address: HTMLInputElement, name: HTMLInputElement, form: HTMLFormElement;

  beforeEach(() => {
    form = document.createElement("form");
    container = document.createElement("div");
    address = document.createElement("input");
    name = document.createElement("input");
    form.append(container, address, name);
    document.body.replaceChildren(form);
  });

  it("offers the public x0x intro video with a valid Autonomi address", () => {
    expect(SPEECH_SAMPLES[0]).toEqual({
      label: "x0x intro video (6 min)",
      address: "3695a74d623705e492cee5c5968a2dbcaab73ba598c9e7c65a9b613eb0df7e62",
      name: "x0x_intro.mp4",
    });
    for (const s of SPEECH_SAMPLES) expect(s.address).toMatch(ADDRESS_RE);
  });

  it("fills the address and file name without submitting the form", () => {
    const submit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", submit);
    const selected = vi.fn();
    address.value = "old";
    name.value = "old.mp3";
    const [button] = renderSpeechSamples(container, SPEECH_SAMPLES, address, name, selected);
    expect(container.hidden).toBe(false);
    expect(button.type).toBe("button");
    expect(button.textContent).toBe("x0x intro video (6 min)");
    button.click();
    expect(address.value).toBe(SPEECH_SAMPLES[0].address);
    expect(name.value).toBe("x0x_intro.mp4");
    expect(selected).toHaveBeenCalledWith(SPEECH_SAMPLES[0]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("renders each configured sample and hides the section when there are none", () => {
    const second = { label: "Another sample", address: "ab".repeat(32), name: "another.m4a" };
    const buttons = renderSpeechSamples(container, [...SPEECH_SAMPLES, second], address, name, () => {});
    expect(buttons).toHaveLength(2);
    buttons[1].click();
    expect(address.value).toBe(second.address);
    expect(name.value).toBe(second.name);
    expect(renderSpeechSamples(container, [], address, name, () => {})).toHaveLength(0);
    expect(container.hidden).toBe(true);
  });
});
