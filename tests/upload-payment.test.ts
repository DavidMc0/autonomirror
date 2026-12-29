import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AutonomiError, UploadError, type UploadRecovery } from "@withautonomi/ant-browser-sdk";
import { expect, it, vi } from "vitest";

vi.mock("@withautonomi/ant-browser-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@withautonomi/ant-browser-sdk")>();
  return {
    ...actual,
    getBrowserCapabilities: () => ({ operations: { uploadBlob: { available: true, missing: [] } } }),
  };
});

const sdk = vi.hoisted(() => ({ upload: vi.fn(), resumeUpload: vi.fn() }));
vi.mock("../src/lib/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/client")>()),
  getClient: async () => sdk,
}));

it("starts uploads in Merkle payment mode and resumes the same retained upload", async () => {
  document.documentElement.innerHTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  const recovery = {
    payments: [],
    pendingPayments: [],
    discard: vi.fn(async () => undefined),
  } as unknown as UploadRecovery;
  sdk.upload.mockRejectedValue(new UploadError(new AutonomiError("UPLOAD_FAILED", "Interrupted"), recovery));
  sdk.resumeUpload.mockRejectedValue(new Error("Stopped by test"));

  const { initUpload } = await import("../src/upload");
  initUpload(() => undefined);
  const input = document.getElementById("up-file") as HTMLInputElement;
  const file = new File(["test upload content"], "test.txt");
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  // The listener resets the input's value.
  Object.defineProperty(input, "value", { configurable: true, writable: true, value: "" });
  input.dispatchEvent(new Event("change"));

  await vi.waitFor(() => {
    expect(document.getElementById("source-upload")!.dataset.state).toBe("error");
  });
  expect(sdk.upload).toHaveBeenCalledWith(file, expect.objectContaining({ paymentMode: "merkle" }));

  (document.getElementById("up-retry") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(sdk.resumeUpload).toHaveBeenCalledTimes(1));
  expect(sdk.resumeUpload.mock.calls[0][0]).toBe(recovery);
  expect(sdk.resumeUpload.mock.calls[0][1]).not.toHaveProperty("paymentMode");
});
