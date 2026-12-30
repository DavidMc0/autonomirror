import type { SpeechSample } from "./speech-config";

/** Render one button per sample. Choosing a sample fills the form; the user starts the download. */
export function renderSpeechSamples(
  container: HTMLElement,
  samples: readonly SpeechSample[],
  address: HTMLInputElement,
  name: HTMLInputElement,
  onSelect: (sample: SpeechSample) => void,
): HTMLButtonElement[] {
  container.hidden = samples.length === 0;
  const list = document.createElement("div");
  list.className = "speech-samples-list";
  const buttons = samples.map((sample) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn speech-small speech-sample";
    button.textContent = sample.label;
    button.addEventListener("click", () => {
      address.value = sample.address;
      name.value = sample.name;
      onSelect(sample);
    });
    list.append(button);
    return button;
  });
  container.querySelector(".speech-samples-list")?.remove();
  container.append(list);
  return buttons;
}
