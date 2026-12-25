import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSite } from "../../../shared/output.ts";
import { musicContent } from "../../content.ts";
import { formatsOf } from "../../docs/commands.ts";
import { TEXTS } from "../../locales/index.ts";
import type { ExportStatus, Song, Transport } from "../../src/engine/contract.ts";
import type { View } from "../../src/view/view.ts";
import { TRIAL } from "../engine/trial.ts";
import { testedSite } from "../site.ts";
import type { Site } from "./site.ts";
import { startSite } from "./site.ts";
import type { StudioPage } from "./studio.ts";
import { expect, StudioPage as Studio, test } from "./studio.ts";

const status = (studio: StudioPage): Promise<ExportStatus> => studio.request("export.status");
const openExport = (studio: StudioPage): Promise<unknown> => studio.request("view.set", { dialog: "export" });

async function lengthen(studio: StudioPage, steps: number): Promise<void> {
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: [{ at: 0, key: 60, velocity: 100, length: 480 }] });
  await studio.request("track.update", { track: track?.id, steps, loop_start: null });
}

async function pressUntil(studio: StudioPage, key: string, id: string): Promise<void> {
  for (let turn = 0; turn < 30 && (await studio.focused()) !== id; turn += 1) await studio.page.keyboard.press(key);
  expect(await studio.focused()).toBe(id);
}

test("the keyboard alone chooses, exports, cancels and exports again, and the focus stays on the button", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 96_000);
  const { keyboard } = studio.page;
  const button = studio.page.locator("#export");
  await keyboard.press("Control+e");
  await expect(studio.page.locator("#export-title")).toBeFocused();
  await expect(studio.page.locator("#export-family")).toHaveCount(0);
  await keyboard.press("Tab");
  const focusedValue = (): Promise<string> => studio.page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? "");
  for (let turn = 0; turn < 4 && (await focusedValue()) !== "wav"; turn += 1) await keyboard.press("Tab");
  await keyboard.press("ArrowRight");
  expect(await focusedValue()).toBe("aiff");
  await expect(studio.page.locator("[data-format=aiff]")).toBeVisible();
  await expect(studio.page.locator("[data-format=wav]")).toBeHidden();
  await pressUntil(studio, "Tab", "export-aiff-per_track");
  await keyboard.press("Space");
  await expect(studio.page.locator("#export-aiff-per_track")).toBeChecked();
  await keyboard.press("Space");
  await pressUntil(studio, "Tab", "export");
  await keyboard.press("Enter");
  await expect(button).toHaveText("Cancel the export");
  await expect(button).toBeFocused();
  await expect(studio.page.locator("#export-progress")).toBeVisible();
  await keyboard.press("Enter");
  await expect(button).toHaveText("Export");
  await expect(button).toBeFocused();
  await expect(studio.page.locator("#export-progress")).toBeHidden();
  expect((await status(studio)).state).toBe("idle");
  const saving = studio.page.waitForEvent("download");
  await keyboard.press("Enter");
  expect((await saving).suggestedFilename()).toBe("New song.aiff");
  await expect(button).toHaveText("Export");
  await expect(button).toBeFocused();
  await expect(studio.page.locator("#export-state")).toHaveText(/^New song\.aiff is ready: [\d.]+ MB\.$/);
  await keyboard.press("Escape");
  await expect(studio.page.locator("#export-dialog")).toBeHidden();
});

test("the estimated size is the size of the file, and is a maximum when silence ends the song", async ({ studio }) => {
  await studio.open();
  await studio.request("song.loop", { start: 0 });
  await openExport(studio);
  const estimate = studio.page.locator("#export-estimate");
  await expect(estimate).toHaveText(/^Estimated size: /);
  const shown = async (): Promise<string> => /size: (.*?)\. Length/i.exec((await estimate.textContent()) ?? "")?.[1] ?? "";
  const whole = await shown();
  await studio.page.locator("#export-wav-channels").getByText("Mono").click();
  await expect.poll(shown).not.toBe(whole);
  const saving = studio.page.waitForEvent("download");
  await studio.page.locator("#export").click();
  await saving;
  await expect(studio.page.locator("#export-state")).toHaveText(`New song.wav is ready: ${await shown()}.`);
  expect((await status(studio)).options).toEqual({ format: "wav", sample_rate: 48_000, channels: 1, quality: (await studio.request<Transport>("transport.status")).quality, loops: 2, fade_seconds: 5, per_track: false });
  await studio.request("song.loop", { start: null });
  await expect(estimate).toHaveText(/^Size: .+ at most\. Length: .+ at most\.$/);
});

test("the choices are kept for the next visit, and one that is unknown gives the default", async ({ studio, tab }) => {
  await studio.open();
  await openExport(studio);
  await studio.page.locator("#export-format-sound").getByText("AIFF").click();
  await studio.page.locator("#export-aiff-loops").fill("7");
  await studio.page.keyboard.press("Enter");
  await studio.page.locator("#export-aiff-sample_rate").getByText("44,100 Hz").click();
  const { export_options } = await studio.request<View>("view.get");
  expect(export_options).toEqual({ loops: 7, sample_rate: 44_100 });
  await studio.drawn();
  await studio.page.close();
  const next = await tab();
  await next.open();
  await openExport(next);
  await expect(next.page.locator("#export-aiff-loops")).toHaveValue("7");
  await expect(next.page.locator("#export-aiff-sample_rate input:checked")).toHaveValue("44100");
  await next.page.evaluate(() => localStorage.setItem("playdqmj1-music.export", '{"export_format":"aiff","export_options":{"loops":7,"sample_rate":11025}}'));
  await next.page.reload();
  await next.ready();
  await openExport(next);
  await expect(next.page.locator("#export-aiff-loops")).toHaveValue("7");
  await expect(next.page.locator("#export-aiff-sample_rate input:checked")).toHaveValue("48000");
});

test("a program chains three exports from its listener, and opens a song from it", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 960);
  await openExport(studio);
  const chained = await studio.page.evaluate(() => new Promise<{ states: string[]; sizes: (number | undefined)[] }>((resolve) => {
    const music = window.playdqmj1Music;
    if (!music) throw new Error("no commands");
    const start = (): void => void music.request({ method: "export.start", params: { format: "wav", loops: 1, fade_seconds: 0 } });
    const [states, sizes]: [string[], (number | undefined)[]] = [[], []];
    music.on("export.changed", (params) => {
      const { state } = params as { state: string };
      states.push(state);
      if (state !== "done") return;
      void music.takeExport().then((file) => {
        sizes.push(file?.size);
        if (sizes.length < 3) return start();
        void music.request({ method: "song.new", params: { title: "Next", bank: { source: "console" } } }).then(() => resolve({ states, sizes }));
      });
    });
    start();
  }));
  expect(chained.states).toEqual(["running", "done", "running", "done", "running", "done", "idle"]);
  expect(chained.sizes[0]).toBeGreaterThan(44);
  expect(new Set(chained.sizes).size).toBe(1);
  await expect(studio.page.locator("#export-state")).toHaveText("");
  expect(await studio.page.evaluate(() => window.playdqmj1Music?.takeExport())).toBeNull();
});

test("an export started or a song opened inside the event itself leaves the page right", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 960);
  await openExport(studio);
  await studio.page.evaluate(() => {
    const music = window.playdqmj1Music;
    let ended = 0;
    const start = (): void => void music?.request({ method: "export.start", params: { format: "wav", loops: 1, fade_seconds: 0 } });
    music?.on("export.changed", (params) => {
      if ((params as { state: string }).state !== "done") return;
      ended += 1;
      Object.assign(window, { ended });
      if (ended < 3) start();
      if (ended === 4) void music.request({ method: "song.new", params: { title: "Next", bank: { source: "console" } } });
    });
    start();
  });
  await expect.poll(() => studio.page.evaluate("window.ended")).toBe(3);
  await expect(studio.page.locator("#export-state")).toHaveText(/^New song\.wav is ready/);
  expect(await studio.page.evaluate(async () => (await window.playdqmj1Music?.takeExport())?.size)).toBe((await status(studio)).bytes);
  await studio.request("export.start", { format: "wav" });
  await expect.poll(() => studio.title()).toBe("Next");
  await expect(studio.page.locator("#export-state")).toHaveText("");
  expect(await studio.page.evaluate(() => window.playdqmj1Music?.takeExport())).toBeNull();
});

test("a refused opening leaves the export that runs", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 48_000);
  await studio.request("export.start", { format: "wav" });
  await expect(studio.request("song.open", { file: "{}" })).rejects.toThrow();
  expect((await status(studio)).state).not.toBe("idle");
  await expect.poll(async () => (await status(studio)).state, { timeout: 20_000 }).toBe("done");
});

test("an export leaves the page its images, and tells how far it is", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 96_000);
  await openExport(studio);
  const { longest, wrong, seen } = await studio.page.evaluate(() => new Promise<{ longest: number; wrong: string[]; seen: number }>((resolve) => {
    const [wrong, percents]: [string[], Set<string>] = [[], new Set()];
    let [last, longest] = [0, 0];
    const look = async (now: number): Promise<void> => {
      if (last > 0) longest = Math.max(longest, now - last);
      last = now;
      requestAnimationFrame((next) => void look(next));
    };
    requestAnimationFrame((now) => void look(now));
    const read = async (): Promise<void> => {
      const { state, progress } = (await window.playdqmj1Music?.request<{ state: string; progress: number }>({ method: "export.status" })) ?? { state: "", progress: 0 };
      const told = document.querySelector("#export-percent")?.textContent ?? "";
      if (state !== "running") return resolve({ longest, wrong, seen: percents.size });
      percents.add(told);
      if (told !== "" && Math.abs(Number.parseInt(told, 10) - progress * 100) > 15) wrong.push(`${told} for ${progress}`);
      setTimeout(() => void read(), 20);
    };
    void window.playdqmj1Music?.request({ method: "export.start", params: { format: "wav" } }).then(read);
  }));
  expect(wrong).toEqual([]);
  expect(seen).toBeGreaterThan(4);
  expect(longest).toBeLessThan(400);
});

for (const [language, path] of [["English", ""], ["French", "fr/"], ["Japanese", "ja/"]] as const) {
  test(`every dialog fits a low screen: its title and its buttons stay, and its body scrolls, in ${language}`, async ({ studio }) => {
    await studio.page.setViewportSize({ width: 390, height: 420 });
    await studio.open(path);
    for (const dialog of ["new", "export", "help", "replace", "delete"]) {
      await studio.request("view.set", { dialog });
      const shown = studio.page.locator(`#${dialog}-dialog`);
      await expect(shown).toBeVisible();
      await studio.page.setInputFiles("#project-input", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{}") });
      await expect(shown.getByRole("alert")).not.toHaveText("");
      expect(await shown.evaluate((element) => {
        const parts = [element, ...element.querySelectorAll("h2, .dialog-notice, .answers button")].map((each) => each.getBoundingClientRect());
        const body = element.querySelector(".body");
        return { inside: parts.every(({ top, bottom, left, right }) => top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth), over: element.scrollHeight - element.clientHeight, scrolls: body ? getComputedStyle(body).overflowY : "", room: body?.clientHeight ?? 0 };
      }), dialog).toEqual({ inside: true, over: 0, scrolls: "auto", room: expect.any(Number) });
    }
  });
}

const trial = test.extend<object, { trialSite: Site }>({
  trialSite: [async ({}, use) => {
    const { site, remove } = testedSite("tests/engine/trial.ts", ({ code }) => musicContent(TEXTS[code], [], formatsOf(TRIAL)));
    const folder = mkdtempSync(join(tmpdir(), "trial-"));
    await writeSite(site, folder);
    const served = await startSite(folder);
    await use(served);
    await served.close();
    rmSync(folder, { recursive: true, force: true });
    remove();
  }, { scope: "worker" }],
});

trial("a format added to the registry alone has its family, its presets, its values off and its request", async ({ page, trialSite }) => {
  const studio = new Studio(page, trialSite);
  await studio.open("fr/");
  await openExport(studio);
  const dialog = page.locator("#export-dialog");
  await expect(dialog.getByRole("radiogroup", { name: "Type" }).getByRole("radio")).toHaveCount(2);
  const rate = (format: string, value: number) => page.locator(`#export-${format}-sample_rate input[value="${value}"]`);
  await expect(dialog.getByRole("radiogroup", { name: "Qualité" })).toBeHidden();
  await dialog.getByText("44 100 Hz").first().click();
  await expect(rate("wav", 44_100)).toBeChecked();
  await dialog.getByRole("radio", { name: "Partition" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/^Trial n’accepte pas 44\s100 Hz\. Fréquence : 48\s000 Hz\.$/);
  await expect(dialog.getByRole("radiogroup", { name: "Format" }).getByRole("radio")).toHaveCount(1);
  await expect(rate("trial", 48_000)).toBeChecked();
  for (const value of [44_100, 32_768]) {
    await expect(rate("trial", value)).toBeDisabled();
    await expect(rate("trial", value)).toHaveAccessibleDescription(/^Trial n’accepte pas 44\s100 Hz, 32\s768 Hz\.$/);
  }
  await expect(page.locator("#export-trial-sample_rate")).toHaveAccessibleDescription(/^Trial n’accepte pas/);
  await expect(page.locator("#export-trial-sample_rate-refused")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Meilleure" })).toBeChecked();
  await dialog.getByRole("radio", { name: "Équilibrée" }).click();
  await expect(page.locator("#export-trial-bitrate")).toHaveValue("190");
  await page.locator("#export-trial-gain").fill("2.5");
  await page.locator("#export-trial-author").fill("Une personne");
  await page.locator("#export-trial-per_track").check();
  await page.locator("#export-trial-quality").getByText("Console").click();
  await expect(dialog.getByRole("radio", { name: "Équilibrée" })).toBeChecked();
  const saving = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await saving).suggestedFilename()).toMatch(/\.trial$/);
  expect((await status(studio)).options).toEqual({ format: "trial", sample_rate: 48_000, quality: "classic", bitrate: 190, bitrate_mode: "variable", gain: 2.5, author: "Une personne", per_track: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await studio.drawn();
  expect(await dialog.locator(".body").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
});
