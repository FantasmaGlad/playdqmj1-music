import type { Song, Transport } from "../../src/engine/contract.ts";
import type { StudioPage } from "./studio.ts";
import { DEVICE_OPENS_WITHIN_MS, expect, test } from "./studio.ts";

const EXPORT = { format: "wav", sample_rate: 48_000, loops: 1, fade_seconds: 0 };

async function addNote(studio: StudioPage): Promise<void> {
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: [{ at: 0, key: 60, velocity: 100, length: 480 }] });
}

async function makeLong(studio: StudioPage): Promise<void> {
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("track.update", { track: track?.id, steps: 48_000, loop_start: null });
}

const exportedBytes = (studio: StudioPage): Promise<number | null> => studio.page.evaluate(async () => (await window.playdqmj1Music?.takeExport())?.size ?? null);
const exportState = async (studio: StudioPage): Promise<string> => (await studio.request<{ state: string }>("export.status")).state;

test("a note is heard through the engine", async ({ studio }) => {
  await studio.open();
  await addNote(studio);
  await studio.page.locator("#play").click();
  await expect.poll(async () => (await studio.request<Transport>("transport.status")).voices.length, { timeout: DEVICE_OPENS_WITHIN_MS }).toBe(1);
  await expect(studio.notice).toBeHidden();
  await studio.request("transport.stop");
  await expect(studio.page.locator("#voices-count")).toHaveText("0 of 16 voices");
});

test("a processor that stops leaves no voice shown as sounding", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const { connect } = AudioNode.prototype;
    AudioNode.prototype.connect = function (this: AudioNode, ...given: [never]) {
      Object.assign(window, { synth: this });
      return connect.apply(this, given);
    } as never;
  });
  await studio.open();
  await addNote(studio);
  await studio.page.locator("#play").click();
  await expect(studio.page.locator("#voices-count")).toHaveText("1 of 16 voices", { timeout: DEVICE_OPENS_WITHIN_MS });
  await studio.page.evaluate(() => {
    const { synth } = window as unknown as { synth: AudioWorkletNode };
    synth.disconnect();
    synth.dispatchEvent(new Event("processorerror"));
  });
  await expect(studio.notice).toContainText("The sound stopped: the audio processor stopped");
  await expect(studio.page.locator("#voices-count")).toHaveText("0 of 16 voices");
  expect(await studio.state()).toBe("stopped");
});

async function staysSilent(studio: StudioPage): Promise<void> {
  await studio.open();
  await addNote(studio);
  await studio.page.locator("#play").click();
  await expect(studio.notice).toContainText("The sound stopped:");
  await expect.poll(() => studio.state()).toBe("stopped");
  await studio.notice.getByRole("button", { name: "Close the message" }).click();
  await expect(studio.notice).toBeHidden();
  await studio.page.locator("#play").click();
  await expect(studio.notice).toContainText("The sound stopped:");
  expect(await studio.state()).toBe("stopped");
  await addNote(studio);
}

test("a sound whose script is absent stops the song, and is told at each try", async ({ remove, studio }) => {
  remove(/worklet-.*\.js$/);
  await staysSilent(studio);
});

test("a sound that the browser refuses stops the song, and is told at each try", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    window.AudioContext = class { constructor() { throw new DOMException("no device", "NotSupportedError"); } } as never;
  });
  await staysSilent(studio);
});

test("an export refused leaves the one before, an export started replaces it", async ({ studio }) => {
  await studio.open();
  await addNote(studio);
  await studio.request("export.start", EXPORT);
  await expect.poll(() => exportState(studio)).toBe("done");
  const first = await exportedBytes(studio);
  expect(first).toBeGreaterThan(44);
  await expect(studio.request("export.start", { ...EXPORT, sample_rate: 1 })).rejects.toThrow();
  expect(await exportedBytes(studio)).toBe(first);
  await studio.request("song.rename", { title: "Changed" });
  const replaced = await studio.page.evaluate(async (params) => {
    await window.playdqmj1Music?.request({ method: "export.start", params });
    return (await window.playdqmj1Music?.takeExport()) ?? null;
  }, EXPORT);
  expect(replaced).toBeNull();
  await expect.poll(() => exportedBytes(studio)).toBe(first);
});

test("an export is named after the song that it holds, and leaves with it", async ({ studio }) => {
  await studio.open();
  const exported = (): Promise<{ name: string; bytes: number }> => studio.request("file.save", { kind: "export" });
  const next = (title: string): Promise<unknown> => studio.request("song.new", { title, bank: { source: "console" } });
  await studio.rename("First");
  await addNote(studio);
  await studio.request("export.start", EXPORT);
  await studio.rename("Renamed");
  await expect.poll(() => exportState(studio)).toBe("done");
  expect((await exported()).name).toBe("First.wav");
  await next("Other");
  expect(await exported()).toEqual({ name: "", bytes: 0 });
  expect([await exportedBytes(studio), await exportState(studio)]).toEqual([null, "idle"]);
  await studio.request("view.set", { dialog: "export" });
  await expect(studio.page.locator("#export")).toHaveAttribute("aria-disabled", "true");
  await expect(studio.page.locator("#export-state")).toHaveText("");
  await studio.request("track.add", { name: "Long", program: 0 });
  await makeLong(studio);
  await studio.request("export.start", EXPORT);
  await next("Last");
  expect([await exportState(studio), await exported()]).toEqual(["idle", { name: "", bytes: 0 }]);
});

test("an export is announced when it starts and when it ends, not at each percent", async ({ studio }) => {
  await studio.open();
  await addNote(studio);
  await makeLong(studio);
  await studio.request("view.set", { dialog: "export" });
  await expect(studio.page.locator("#export-estimate")).toHaveText(/8:\d\d/);
  await studio.page.evaluate(() => {
    const announced: string[] = [];
    Object.assign(window, { announced });
    const dialog = document.querySelector("#export-dialog");
    if (!dialog) throw new Error("no dialog");
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const live = target instanceof Element ? target.closest("output, [role=status], [role=alert], [aria-live]") : null;
        if (live && live.getAttribute("aria-live") !== "off" && live.textContent) announced.push(live.textContent);
      }
    }).observe(dialog, { childList: true, subtree: true });
  });
  await studio.page.locator("#export").click();
  await expect(studio.page.locator("#export-percent")).toHaveText(/^[1-9]\d?%$/);
  await expect(studio.page.locator("#export-state")).toHaveText(/^New song\.wav is ready: /, { timeout: 20_000 });
  await expect(studio.page.locator("#export-percent")).toHaveText("");
  expect(await studio.page.evaluate("window.announced")).toEqual(["Making the file", expect.stringMatching(/^New song\.wav is ready: /)]);
});

test("an export goes on at its pace where the browser holds the timers back, as in a hidden tab", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const { setTimeout: own } = window;
    window.setTimeout = ((run: () => void, delay = 0) => own(run, Math.max(1_000, delay))) as never;
  });
  await studio.open();
  await addNote(studio);
  await makeLong(studio);
  await studio.request("view.set", { dialog: "export" });
  await studio.page.locator("#export").click();
  await expect(studio.page.locator("#export-state")).toHaveText(/^New song\.wav is ready: /, { timeout: 15_000 });
});
