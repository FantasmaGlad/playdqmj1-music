import type { Song } from "../../src/engine/contract.ts";
import type { StudioPage } from "./studio.ts";
import { DEVICE_OPENS_WITHIN_MS, expect, test } from "./studio.ts";

const written = async (studio: StudioPage): Promise<number> => (await studio.request<Song>("song.get")).tracks.reduce((sum, { notes }) => sum + notes, 0);

test("letters typed in a field write no notes, the same letters on the page do", async ({ studio }) => {
  await studio.open();
  await studio.request("view.set", { write: true });
  await studio.page.locator("#title").click();
  await studio.page.keyboard.type("sad");
  expect(await written(studio)).toBe(0);
  await studio.page.locator("#note-grid").focus();
  await studio.page.keyboard.type("sad");
  await expect.poll(() => written(studio)).toBe(3);
});

test("a note held on the keyboard stops when the page loses the focus", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const { postMessage } = MessagePort.prototype;
    Object.assign(window, { commands: 0 });
    MessagePort.prototype.postMessage = function (this: MessagePort, ...given: [unknown]) {
      (window as unknown as { commands: number }).commands += 1;
      postMessage.apply(this, given);
    };
  });
  const commands = (): Promise<number> => studio.page.evaluate(() => (window as unknown as { commands: number }).commands);
  await studio.open();
  await studio.page.locator("#note-grid").focus();
  await studio.page.keyboard.down("a");
  await expect(studio.page.locator("#voices-count")).toHaveText("1 of 16 voices", { timeout: DEVICE_OPENS_WITHIN_MS });
  const held = await commands();
  await studio.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(commands).toBeGreaterThan(held);
});

test("a file too large for a project is refused without being read", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    Blob.prototype.text = async () => { throw new Error("the file is read"); };
  });
  await studio.open();
  await studio.page.setInputFiles("#project-input", { name: "large.json", mimeType: "application/json", buffer: Buffer.alloc((16 << 20) + 1, 0x20) });
  await expect(studio.notice).toContainText("This file cannot be read.");
});
