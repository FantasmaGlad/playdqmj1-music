import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const DIALOGS = ["new", "export", "replace", "delete", "help"] as const;
const UNREADABLE = { name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{}") };

const told = (studio: StudioPage, dialog: string) => studio.page.locator(`#${dialog}-dialog`).getByRole("alert");

async function expectOnTop(studio: StudioPage, dialog: string, text: string): Promise<void> {
  await expect(told(studio, dialog)).toHaveText(text);
  expect(await told(studio, dialog).evaluate((message) => {
    const { left, right, top, bottom } = message.getBoundingClientRect();
    return document.elementFromPoint((left + right) / 2, (top + bottom) / 2) === message;
  })).toBe(true);
  await expect(studio.notice).toBeHidden();
}

test("a message told while a dialog is open is read in it, and leaves with it", async ({ studio }) => {
  await studio.open();
  for (const dialog of DIALOGS) {
    await studio.request("view.set", { dialog });
    await expect(studio.page.locator(`#${dialog}-dialog`)).toBeVisible();
    await expect(told(studio, dialog)).toHaveText("");
    await studio.page.setInputFiles("#project-input", UNREADABLE);
    await expectOnTop(studio, dialog, "This file cannot be read.");
    await studio.request("view.set", { dialog: "none" });
    await studio.drawn();
    await expect(studio.notice).toBeHidden();
    await studio.request("view.set", { dialog });
    await expect(told(studio, dialog)).toHaveText("");
    await studio.request("view.set", { dialog: "none" });
  }
  await studio.page.setInputFiles("#project-input", UNREADABLE);
  await expect(studio.notice).toContainText("This file cannot be read.");
});

test("a refusal of the export is read in its dialog until the next gesture", async ({ studio }) => {
  await studio.open();
  const [track] = (await studio.request<{ tracks: { id: number }[] }>("song.get")).tracks;
  await studio.request("track.remove", { track: track?.id });
  await studio.request("view.set", { dialog: "export" });
  const [loops, start] = [studio.page.locator("#export-loops"), studio.page.locator("#export-start")];
  await loops.fill("999");
  await loops.press("Enter");
  await expectOnTop(studio, "export", "Times through the loop: from 1 to 20, in steps of 1.");
  await studio.page.keyboard.press("Tab");
  await expect(told(studio, "export")).toHaveText("");
  await start.click();
  await expect(told(studio, "export")).not.toHaveText("");
  await expect(studio.notice).toBeHidden();
  await studio.page.locator("#export-title").click();
  await expect(told(studio, "export")).toHaveText("");
  await loops.fill("999");
  await start.click();
  await expect(told(studio, "export")).not.toHaveText("");
});
