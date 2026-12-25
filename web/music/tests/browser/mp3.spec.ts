import { readFileSync } from "node:fs";
import type { Download } from "@playwright/test";
import type { ExportStatus, Song } from "../../src/engine/contract.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const NO_ENCODER = "L’export a échoué : L’encodeur de ce format ne se charge pas, ou a refusé le son. Vérifiez votre connexion, puis réessayez.";

async function openMp3(studio: StudioPage, steps: number): Promise<void> {
  await studio.open("fr/");
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: [{ at: 0, key: 60, velocity: 100, length: 480 }] });
  await studio.request("song.loop", { start: 0, steps });
  await studio.request("view.set", { dialog: "export" });
  await studio.page.locator("#export-format-sound").getByText("MP3").click();
}

async function whole(studio: StudioPage, download: Promise<Download>): Promise<boolean> {
  const bytes = readFileSync(await (await download).path());
  const { bytes: told } = await studio.request<ExportStatus>("export.status");
  return bytes.length === told && bytes.subarray(0, 3).toString("latin1") === "ID3" && bytes.includes("LAME4.");
}

test("the encoder is loaded by the first export to MP3, and by nothing before it", async ({ studio }) => {
  const loaded: string[] = [];
  studio.page.context().on("request", (request) => loaded.push(new URL(request.url()).pathname));
  await openMp3(studio, 960);
  await expect(studio.page.locator("#export-estimate")).toHaveText(/^Taille : environ .+\. Durée : [^ ]+\.$/);
  await studio.request("export.start", { format: "flac", loops: 1 });
  await expect.poll(async () => (await studio.request<ExportStatus>("export.status")).state).toBe("done");
  expect(loaded.filter((path) => /encoder|mp3/.test(path))).toEqual([]);
  const saving = studio.page.waitForEvent("download");
  await studio.page.locator("#export").click();
  expect(await whole(studio, saving)).toBe(true);
  expect(loaded.some((path) => /^\/assets\/encoder-worker-[A-Z0-9]{8}\.js$/.test(path))).toBe(true);
});

test("a file per track is encoded for each of sixteen tracks, one after the other", async ({ studio }) => {
  await openMp3(studio, 192);
  for (let track = 2; track <= 16; track += 1) await studio.request("track.add", { name: `T${track}`, program: 0 });
  await studio.request("export.start", { format: "mp3", per_track: true, loops: 1, fade_seconds: 0 });
  const status = (): Promise<ExportStatus> => studio.request("export.status");
  await expect.poll(async () => (await status()).state, { timeout: 20_000 }).not.toBe("running");
  const { state, name, bytes } = await status();
  expect([state, name?.endsWith(".zip"), bytes > 16 * 40_000]).toEqual(["done", true, true]);
});

test("32,768 Hz is off for the MP3 with its reason, and a preset sets the bitrate", async ({ studio }) => {
  await openMp3(studio, 960);
  const { page } = studio;
  const dialog = page.locator("#export-dialog");
  const console32 = page.locator('#export-mp3-sample_rate input[value="32768"]');
  await expect(console32).toBeDisabled();
  await expect(console32).toHaveAccessibleDescription(/^MP3 n’accepte pas 32\s768 Hz\.$/);
  await expect(page.locator("#export-mp3-sample_rate-refused")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Meilleure" })).toBeChecked();
  await expect(page.locator("#export-mp3-bitrate input:checked")).toHaveValue("320");
  await dialog.getByRole("radio", { name: "Équilibrée" }).click();
  await expect(page.locator("#export-mp3-bitrate input:checked")).toHaveValue("192");
  await expect(page.locator("#export-mp3-bitrate_mode input:checked")).toHaveValue("variable");
  await page.locator("#export-format-sound").getByText("WAV").click();
  await dialog.getByText("32 768 Hz").first().click();
  await page.locator("#export-format-sound").getByText("MP3").click();
  await expect(dialog.getByRole("alert")).toHaveText(/^MP3 n’accepte pas 32\s768 Hz\. Fréquence : 48\s000 Hz\.$/);
  await expect(dialog.getByRole("radio", { name: "Équilibrée" })).toBeChecked();
});

test("an MP3 export cancelled in the middle leaves nothing, and the next one is whole", async ({ studio }) => {
  await openMp3(studio, 48_000);
  const button = studio.page.locator("#export");
  const downloads: string[] = [];
  studio.page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await button.click();
  await expect.poll(async () => (await studio.request<ExportStatus>("export.status")).progress).toBeGreaterThan(0.01);
  await button.click();
  expect((await studio.request<ExportStatus>("export.status")).state).toBe("idle");
  await expect(button).toHaveText("Exporter");
  await studio.request("song.loop", { start: 0, steps: 960 });
  await studio.drawn();
  const saving = studio.page.waitForEvent("download");
  await button.click();
  expect(await whole(studio, saving)).toBe(true);
  expect(downloads).toHaveLength(1);
});

test("an encoder that cannot be loaded is told in the dialog, and the export works once the connection is back", async ({ studio }) => {
  await openMp3(studio, 960);
  const { page } = studio;
  await page.context().setOffline(true);
  await page.locator("#export").click();
  await expect(page.locator("#export-state")).toHaveText(NO_ENCODER);
  await expect(page.locator("#export")).toHaveText("Exporter");
  await expect(page.locator("#export-progress")).toBeHidden();
  await page.context().setOffline(false);
  const saving = page.waitForEvent("download");
  await page.locator("#export").click();
  expect(await whole(studio, saving)).toBe(true);
});
