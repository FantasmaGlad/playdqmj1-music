import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSite } from "../../../shared/output.ts";
import { musicContent } from "../../content.ts";
import { formatsOf } from "../../docs/commands.ts";
import { TEXTS } from "../../locales/index.ts";
import { fill } from "../../locales/text.ts";
import type { ExportStatus, Note, Song, Track, Transport } from "../../src/engine/contract.ts";
import type { ExportFormat } from "../../src/exports.ts";
import type { View } from "../../src/view/view.ts";
import { CONTRACT } from "../engine/contract.ts";
import { FAILING } from "../engine/studio.ts";
import { testedSite } from "../site.ts";
import { TRIAL_FORMATS, trialText } from "../trial.ts";
import type { Site } from "./site.ts";
import { startSite } from "./site.ts";
import type { StudioPage } from "./studio.ts";
import { expect, StudioPage as Studio, test } from "./studio.ts";

const FORMATS = formatsOf(CONTRACT);
const familiesOf = (formats: readonly ExportFormat[]): string[] => [...new Set(formats.map(({ family }) => family))];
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
  await expect(studio.page.locator("#export-family").getByRole("radio")).toHaveCount(familiesOf(FORMATS).length);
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

test("a FLAC file has a size that is told as a guess, and the artist is kept through the other formats and the next visit", async ({ studio, tab }) => {
  await studio.open("fr/");
  await studio.request("song.loop", { start: 0 });
  await openExport(studio);
  const { page } = studio;
  await page.locator("#export-format-sound").getByText("FLAC").click();
  await expect(page.locator("#export-estimate")).toHaveText(/^Taille : environ .+\. Durée : [^ ]+\.$/);
  await expect(page.locator("#export-flac-artist")).toHaveAccessibleName("Auteur (facultatif)");
  await page.locator("#export-flac-artist").fill("Zoé 作者");
  const saving = page.waitForEvent("download");
  await page.locator("#export").click();
  const file = await saving;
  expect(file.suggestedFilename()).toMatch(/\.flac$/);
  const bytes = readFileSync(await file.path());
  expect([bytes.subarray(0, 4).toString("latin1"), bytes.includes("ARTIST=Zoé 作者"), bytes.length]).toEqual(["fLaC", true, (await status(studio)).bytes]);
  await studio.request("song.loop", { start: null });
  await expect(page.locator("#export-estimate")).toHaveText(/^Taille : environ .+\. Durée : .+ au plus\.$/);
  await page.locator("#export-format-sound").getByText("WAV").click();
  await expect(page.locator("#export-flac-artist")).toBeHidden();
  await studio.drawn();
  await page.close();
  const next = await tab();
  await next.open("fr/");
  await openExport(next);
  await next.page.locator("#export-format-sound").getByText("FLAC").click();
  await expect(next.page.locator("#export-flac-artist")).toHaveValue("Zoé 作者");
});

test("three exports started inside the event of the one before are three whole files, each under its name", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 960);
  await openExport(studio);
  const files = await studio.page.evaluate(() => new Promise<unknown[]>((resolve) => {
    const api = window.playdqmj1Music;
    if (!api) throw new Error("no commands");
    const files: Promise<unknown>[] = [];
    const start = (channels: number): void => {
      void api.request({ method: "song.rename", params: { title: `T${files.length + 1}` } });
      void api.request({ method: "export.start", params: { format: "wav", channels } });
    };
    api.on("export.changed", (params) => {
      if ((params as { state: string }).state !== "done") return;
      const told = Promise.all([api.request<{ name: string; bytes: number }>({ method: "export.status" }), api.takeExport()]);
      files.push(told.then(async ([{ name, bytes }, blob]) => [name, blob?.type, blob?.size === bytes, new DataView((await blob?.arrayBuffer()) ?? new ArrayBuffer(8)).getUint32(4, true) + 8 === bytes]));
      if (files.length < 3) start(files.length);
      else void Promise.all(files).then(resolve);
    });
    start(2);
  }));
  expect(files).toEqual(["T1.wav", "T2.wav", "T3.wav"].map((name) => [name, "audio/wav", true, true]));
  await expect(studio.page.locator("#export-state")).toHaveText(/^T3\.wav is ready/);
  expect((await studio.request<{ name: string }>("file.save", { kind: "export" })).name).toBe("T3.wav");
});

test("a song opened inside the event of a finished export leaves none, twice in a row", async ({ studio }) => {
  await studio.open();
  await openExport(studio);
  await studio.page.evaluate(() => {
    const api = window.playdqmj1Music;
    api?.on("export.changed", (params) => {
      if ((params as { state: string }).state === "done") void api.request({ method: "song.new", params: { title: "Next", bank: { source: "console" } } });
    });
  });
  for (const title of ["First", "Second"]) {
    await studio.rename(title);
    if (title === "Second") await studio.request("track.add", { name: "", program: 0 });
    await studio.request("export.start", { format: "wav" });
    await expect.poll(() => studio.title()).toBe("Next");
    await expect(studio.page.locator("#export-state")).toHaveText("");
    await expect(studio.page.locator("#export")).toHaveAttribute("aria-disabled", "true");
    expect(await studio.request("file.save", { kind: "export" })).toEqual({ name: "", bytes: 0 });
    expect((await status(studio)).state).toBe("idle");
  }
});

test("an export cancelled and started again keeps no piece of the first", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 9_600);
  const file = await studio.page.evaluate(() => new Promise<unknown>((resolve) => {
    const api = window.playdqmj1Music;
    if (!api) throw new Error("no commands");
    const states: string[] = [];
    const start = (): void => void api.request({ method: "export.start", params: { format: "wav" } });
    api.on("export.changed", (params) => {
      const { state } = params as { state: string };
      states.push(state);
      if (state === "running" && states.length === 1) setTimeout(() => void api.request({ method: "export.cancel" }), 60);
      if (state === "idle") start();
      if (state === "done") void Promise.all([api.request<{ bytes: number }>({ method: "export.status" }), api.takeExport()]).then(([{ bytes }, blob]) => resolve({ states, isWhole: blob?.size === bytes }));
    });
    start();
  }));
  expect(file).toEqual({ states: ["running", "idle", "running", "done"], isWhole: true });
});

test("the size is asked once for each image, and only after a change", async ({ studio }) => {
  await studio.open();
  await openExport(studio);
  await expect(studio.page.locator("#export-estimate")).not.toBeEmpty();
  const asked = await studio.page.evaluate(async () => {
    const { stringify } = JSON;
    let count = 0;
    JSON.stringify = ((value: unknown, ...rest: []) => {
      if ((value as { method?: string } | null)?.method === "export.estimate") count += 1;
      return stringify(value, ...rest);
    }) as typeof stringify;
    const image = (): Promise<void> => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); });
    const counts: number[] = [];
    for (const change of [(turn: number) => ({ export_options: { loops: turn + 1 } }), (turn: number) => ({ left: turn })]) {
      count = 0;
      for (let turn = 0; turn < 50; turn += 1) void window.playdqmj1Music?.request({ method: "view.set", params: change(turn) });
      await image();
      counts.push(count);
    }
    return counts;
  });
  expect(asked).toEqual([1, 0]);
});

test("a refused opening leaves the export that runs", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 48_000);
  await studio.request("export.start", { format: "wav" });
  await expect(studio.request("song.open", { file: "{}" })).rejects.toThrow();
  expect((await status(studio)).state).not.toBe("idle");
  await expect.poll(async () => (await status(studio)).state, { timeout: 20_000 }).toBe("done");
});

test("a double click, or Enter held, starts one export, and another gesture cancels it", async ({ studio }) => {
  await studio.open();
  await lengthen(studio, 48_000);
  await openExport(studio);
  const { keyboard } = studio.page;
  const button = studio.page.locator("#export");
  const downloads: string[] = [];
  studio.page.on("download", (file) => downloads.push(file.suggestedFilename()));
  const told = studio.page.locator("#export-state");
  for (const [turn, gesture] of [() => button.dblclick(), async () => {
    await button.focus();
    for (let press = 0; press < 4; press += 1) await keyboard.down("Enter");
    await keyboard.up("Enter");
  }].entries()) {
    await studio.rename(`Gesture ${turn}`);
    await gesture();
    expect((await status(studio)).state).toBe("running");
    await expect(told).toHaveText(new RegExp(`^Gesture ${turn}\\.wav is ready`), { timeout: 20_000 });
    await expect.poll(() => downloads.length).toBe(turn + 1);
  }
  for (const cancel of [() => button.click(), () => keyboard.press("Enter"), () => keyboard.press("Space")]) {
    await button.click();
    expect((await status(studio)).state).toBe("running");
    await cancel();
    expect((await status(studio)).state).toBe("idle");
  }
  expect(downloads).toEqual(["Gesture 0.wav", "Gesture 1.wav"]);
});

async function crowd(studio: StudioPage): Promise<void> {
  await studio.request("song.new", { title: "Foule", bank: { source: "console" } });
  const note = { key: 60, velocity: 100, length: 12 };
  const parts: readonly (readonly [program: number, starts: readonly number[]])[] = [[8, [0, 24, 48]], ...Array.from({ length: 5 }, () => [1, [0]] as const)];
  for (const [program, starts] of parts) {
    const { id } = await studio.request<Track>("track.add", { name: "", program });
    await studio.request("note.add", { track: id, notes: starts.map((at) => ({ ...note, at })) });
  }
  await studio.request("song.loop", { start: 0, steps: 192 });
}

for (const width of [1280, 390]) {
  test(`the notes that the console would lose are told by cause, and the file leaves all the same, at ${width} pixels`, async ({ studio }) => {
    await studio.page.setViewportSize({ width, height: 844 });
    await studio.open("fr/");
    await crowd(studio);
    await openExport(studio);
    const { page } = studio;
    const [dialog, warning, estimate] = [page.locator("#export-dialog"), page.locator("#export-warning"), page.locator("#export-estimate")];
    const note = dialog.getByText(TEXTS.fr.export.console);
    await expect(estimate).toHaveText(/^Taille estimée : /);
    await expect(warning).toBeHidden();
    await expect(note).toBeHidden();
    await dialog.getByRole("radio", { name: "Nintendo DS" }).first().click();
    await expect(warning.locator("p")).toHaveText([
      "L’export reste possible, mais le fichier ne jouerait pas toutes les notes.",
      "3 notes de bruit resteraient muettes : une musique du jeu n’a aucune voix pour le bruit.",
      "1 note d’onde carrée resterait muette : une musique du jeu n’en joue que quatre à la fois.",
    ]);
    await expect(note).toBeVisible();
    await expect(estimate).toHaveText(/^Taille estimée : .+ Durée d’un tour : 0:02\.0, puis le morceau boucle\.$/);
    await expect(page.locator("#export")).toHaveAccessibleDescription(/3 notes de bruit/);
    expect(await dialog.locator(".body").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
    for (const [label, name] of [["Archive SDAT", "Foule.sdat"], ["ZIP de SSEQ, SBNK et SWAR", "Foule.zip"]] as const) {
      await dialog.getByRole("radio", { name: label }).click();
      const saving = page.waitForEvent("download");
      await page.locator("#export").click();
      expect((await saving).suggestedFilename()).toBe(name);
      await expect(page.locator("#export-state")).toContainText(`${name} est prêt`);
    }
    await dialog.getByRole("radio", { name: "Son", exact: true }).click();
    await expect(warning).toBeHidden();
    await expect(note).toBeHidden();
    await expect(estimate).toHaveText(/\. Durée : /);
  });
}

test("a song that is checked in part says so, without a loss that it does not have", async ({ studio }) => {
  await studio.open("fr/");
  await studio.request("view.set", { dialog: "export", export_format: "nds" });
  await expect(studio.page.locator("#export-estimate")).toHaveText(/\. Durée : /);
  await expect(studio.page.locator("#export-warning")).toBeHidden();
  await lengthen(studio, 96_000);
  await expect(studio.page.locator("#export-warning p")).toHaveText(["Seul le début du morceau a été vérifié : des notes pourraient rester muettes plus loin."]);
});

test("the notes that the console would lose are told anew after each change, and no more once the song is refused", async ({ studio }) => {
  await studio.open("fr/");
  await crowd(studio);
  await studio.request("view.set", { dialog: "export", export_format: "nds" });
  const warning = studio.page.locator("#export-warning");
  const { lossy, losses: { noise, square } } = TEXTS.fr.export;
  await expect(warning.locator("p")).toHaveText([lossy, fill(noise, { count: 3 }), fill(square, { count: 1 })]);
  const { tracks } = await studio.request<Song>("song.get");
  const [first] = await studio.request<Note[]>("note.list", { track: tracks[0]?.id });
  await studio.request("note.remove", { track: tracks[0]?.id, ids: [first?.id] });
  await expect(warning.locator("p")).toHaveText([lossy, fill(noise, { count: 2 }), fill(square, { count: 1 })]);
  await studio.page.evaluate((ids) => {
    for (const track of ids) void window.playdqmj1Music?.request({ method: "track.remove", params: { track } });
  }, tracks.map(({ id }) => id));
  await expect(studio.page.locator("#export-estimate")).toHaveText(TEXTS.fr.errors.empty_song);
  await expect(warning).toBeHidden();
  await expect(warning).toBeEmpty();
});

async function tapOn({ page }: StudioPage, id: string): Promise<() => Promise<void>> {
  const { x, y, width, height } = (await page.locator(id).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  return () => page.touchscreen.tap(x + width / 2, y + height / 2);
}

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  test("two quick taps on the export start one, a later one cancels it, and a tap after another button counts", async ({ studio }) => {
    await studio.open();
    await lengthen(studio, 96_000);
    await openExport(studio);
    await expect(studio.page.locator("#export-estimate")).not.toBeEmpty();
    await studio.drawn();
    const tap = await tapOn(studio, "#export");
    await studio.page.locator("#close-export").evaluate((close) => close.addEventListener("click", (event) => event.stopPropagation()));
    const tapAnother = await tapOn(studio, "#close-export");
    for (const taps of [2, 3]) {
      await tapAnother();
      for (let turn = 0; turn < taps; turn += 1) await tap();
      expect((await status(studio)).state).toBe("running");
      await studio.page.waitForTimeout(600);
      await tap();
      expect((await status(studio)).state).toBe("idle");
      await studio.page.waitForTimeout(600);
    }
  });

  test("the second click, or the second tap, of another button counts", async ({ studio }) => {
    await studio.open();
    const button = studio.page.locator("#zoom-in");
    const tap = await tapOn(studio, "#zoom-in");
    const widthOf = async (): Promise<number> => (await studio.request<View>("view.get")).step_width;
    for (const twice of [() => button.dblclick(), async () => { await tap(); await tap(); }]) {
      await studio.request("view.set", { step_width: 1 });
      await twice();
      expect(await widthOf()).toBeCloseTo(1.25 ** 2, 5);
    }
  });
});

test("the click that refuses a value starts no export, and an emptied field is refused with its limits", async ({ studio }) => {
  await studio.open();
  await studio.request("song.loop", { start: 0 });
  await openExport(studio);
  const [button, told] = [studio.page.locator("#export"), studio.page.locator("#export-notice")];
  for (const [id, value, kept, refusal] of [
    ["loops", "999", "2", "Times through the loop: from 1 to 100, in steps of 1."],
    ["loops", "", "2", "Times through the loop: from 1 to 100, in steps of 1."],
    ["fade_seconds", "", "5", "Fade out, in seconds: from 0 to 60."],
  ] as const) {
    const field = studio.page.locator(`#export-wav-${id}`);
    await field.fill(value);
    await button.click();
    await studio.drawn();
    await expect(told).toHaveText(refusal);
    await expect(field).toHaveValue(kept);
    expect((await status(studio)).state).toBe("idle");
  }
  expect((await studio.request<View>("view.get")).export_options).toEqual({});
  const saving = studio.page.waitForEvent("download");
  await button.click();
  expect((await saving).suggestedFilename()).toBe("New song.wav");
  await expect(told).toHaveText("");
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
    const { site, remove } = testedSite("tests/engine/trial.ts", ({ code }) => musicContent(trialText(TEXTS[code]), [], TRIAL_FORMATS));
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
  await expect(dialog.getByRole("radiogroup", { name: "Type" }).getByRole("radio")).toHaveCount(familiesOf(TRIAL_FORMATS).length);
  const rate = (format: string, value: number) => page.locator(`#export-${format}-sample_rate input[value="${value}"]`);
  await expect(dialog.getByRole("radiogroup", { name: "Qualité" })).toBeHidden();
  await dialog.getByText("44 100 Hz").first().click();
  await expect(rate("wav", 44_100)).toBeChecked();
  await dialog.getByRole("radio", { name: "Partition" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/^Trial n’accepte pas 44\s100 Hz\. Fréquence : 48\s000 Hz\.$/);
  await expect(dialog.getByRole("radiogroup", { name: "Format" }).getByRole("radio")).toHaveCount(TRIAL_FORMATS.filter(({ family }) => family === "score").length);
  await expect(rate("trial", 48_000)).toBeChecked();
  for (const value of [44_100, 32_768]) {
    await expect(rate("trial", value)).toBeDisabled();
    await expect(rate("trial", value)).toHaveAccessibleDescription(/^Trial n’accepte pas 44\s100 Hz, 32\s768 Hz\.$/);
  }
  await expect(page.locator("#export-trial-sample_rate")).toHaveAccessibleDescription(/^Trial n’accepte pas/);
  await expect(page.locator("#export-trial-sample_rate-refused")).toBeVisible();
  const lookOf = (value: number) => page.locator("#export-trial-sample_rate .value", { has: page.locator(`input[value="${value}"]`) }).evaluate((each) => {
    const { borderTopStyle, cursor, opacity } = getComputedStyle(each);
    return { borderTopStyle, cursor, isFaded: Number(opacity) < 1 };
  });
  expect(await lookOf(44_100)).toEqual({ borderTopStyle: "dashed", cursor: "default", isFaded: true });
  expect(await lookOf(48_000)).toEqual({ borderTopStyle: "solid", cursor: "pointer", isFaded: false });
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
  const isUnder = () => dialog.locator(".labelled:visible").evaluateAll((rows) => rows.map((row) => {
    const [name, value] = [row.firstElementChild, row.lastElementChild].map((each) => each?.getBoundingClientRect());
    return name !== undefined && value !== undefined && value.top >= name.bottom;
  }));
  const count = await dialog.locator(".labelled:visible").count();
  expect(count).toBeGreaterThan(5);
  expect(await isUnder()).toEqual(Array(count).fill(false));
  await page.setViewportSize({ width: 390, height: 844 });
  await studio.drawn();
  expect(await isUnder()).toEqual(Array(count).fill(true));
  expect(await dialog.locator(".body").evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
});

trial("an export that fails is told with its cause, in its dialog or on the page once it is closed", async ({ page, trialSite }) => {
  const studio = new Studio(page, trialSite);
  await studio.open("fr/");
  await studio.rename(FAILING);
  await openExport(studio);
  const cause = "L’export a échoué : Le fichier pourrait atteindre 4 Gio ou plus.";
  await page.locator("#export").click();
  await expect(page.locator("#export-state")).toHaveText(cause);
  await expect(page.locator("#export")).toHaveText("Exporter");
  await expect(page.locator("#export-progress")).toBeHidden();
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#export")?.click();
    document.querySelector<HTMLElement>("#close-export")?.click();
  });
  await expect(page.locator("#export-dialog")).toBeHidden();
  await expect(studio.notice).toContainText(cause);
});
