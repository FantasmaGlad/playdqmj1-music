import { readFile } from "node:fs/promises";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

async function work(studio: StudioPage, title: string): Promise<void> {
  await studio.open();
  await studio.rename(title);
  await studio.stores(title);
}

test("a song comes back after a reload, and in the next visit", async ({ studio, tab }) => {
  await work(studio, "MINE");
  await studio.page.reload();
  await studio.ready();
  expect(await studio.title()).toBe("MINE");
  await studio.page.close();
  const next = await tab();
  await next.open();
  expect(await next.title()).toBe("MINE");
  await expect(next.kept).toBeHidden();
  await next.stores("MINE");
  const unsaved = async (): Promise<boolean[]> => (await next.stored()).map((song) => song.unsaved);
  await next.rename("MINE");
  await next.quit();
  expect(await unsaved()).toEqual([true]);
  await next.open();
  await next.request("view.set", { tool: "select" });
  await next.page.waitForTimeout(1_500);
  expect(await unsaved()).toEqual([true]);
  await next.request("file.save", { kind: "project" });
  await expect.poll(unsaved).toEqual([false]);
});

test("a page that waits for the ROM and closes leaves the song alone", async ({ studio, tab }) => {
  await work(studio, "MINE");
  await studio.quit();
  const release = await studio.holdRomLock();
  const waiting = await tab();
  await waiting.start();
  await waiting.page.waitForTimeout(1_500);
  await studio.stores("MINE");
  await waiting.page.close();
  await release();
  await studio.open();
  expect(await studio.title()).toBe("MINE");
});

test("a project opened while the ROM is read stays, and the song of the last visit is offered", async ({ studio, tab }) => {
  await work(studio, "OLD");
  const { file } = await studio.request<{ file: string }>("song.save");
  await studio.quit();
  const other = await tab();
  await other.page.goto(studio.page.url());
  const release = await other.holdRomLock();
  await studio.start();
  await studio.page.setInputFiles("#project-input", { name: "chosen.json", mimeType: "application/json", buffer: Buffer.from(file.replace('"OLD"', '"CHOSEN"')) });
  await expect.poll(() => studio.title()).toBe("CHOSEN");
  await release();
  await studio.ready();
  expect(await studio.title()).toBe("CHOSEN");
  await expect(studio.kept).toContainText("“OLD” is kept in this browser");
  await studio.kept.getByRole("button", { name: "Open it" }).click();
  await expect.poll(() => studio.title()).toBe("OLD");
  await expect(studio.kept).toBeHidden();
});

test("two tabs keep their two songs", async ({ studio, tab }) => {
  await work(studio, "FIRST");
  const second = await tab();
  await second.open();
  expect(await second.title()).toBe("New song");
  await expect(second.kept).toBeHidden();
  await second.request("song.new", { title: "SECOND", bank: { source: "console" } });
  await second.rename("SECOND");
  await studio.rename("FIRST, CHANGED");
  await studio.stores("FIRST, CHANGED", "SECOND");
  for (const { page } of [studio, second]) await page.close();
  const next = await tab();
  await next.open();
  expect(await next.title()).toBe("FIRST, CHANGED");
  await expect(next.kept).toContainText("“SECOND”");
});

test("each tab finds its own song after a reload", async ({ studio, tab }) => {
  await work(studio, "FIRST");
  const second = await tab();
  await second.open();
  await second.rename("SECOND");
  await second.stores("FIRST", "SECOND");
  await Promise.all([studio.page.reload(), second.page.reload()]);
  await Promise.all([studio.ready(), second.ready()]);
  expect([await studio.title(), await second.title()]).toEqual(["FIRST", "SECOND"]);
  await second.page.waitForTimeout(1_500);
  await second.rename("SECOND, LAST CHANGED");
  await second.stores("FIRST", "SECOND, LAST CHANGED");
  await second.page.close();
  await studio.page.reload();
  await studio.ready();
  expect(await studio.title()).toBe("FIRST");
  await expect(studio.kept).toContainText("“SECOND, LAST CHANGED”");
});

test("a change made just before leaving is kept", async ({ studio, tab }) => {
  await work(studio, "ONE");
  await studio.rename("TWO");
  await studio.quit();
  await studio.stores("TWO");
  await studio.open();
  expect(await studio.title()).toBe("TWO");
  await studio.rename("THREE");
  await studio.page.close({ runBeforeUnload: true });
  const next = await tab();
  await next.page.addInitScript(() => window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true }));
  await next.open();
  expect(await next.title()).toBe("THREE");
  await next.page.waitForTimeout(1_500);
  await next.rename("FOUR");
  await next.page.waitForTimeout(100);
  await next.quit();
  await next.page.waitForTimeout(300);
  await next.stores("FOUR");
});

test("a song that cannot be read is left whole, saved as a file, and deleted only when asked", async ({ studio }) => {
  await work(studio, "LATER");
  await studio.quit();
  await studio.damage();
  await studio.open();
  await expect(studio.kept).toContainText("“LATER” is kept in this browser, but this page cannot read it.");
  await studio.rename("NEW");
  await studio.stores("LATER", "NEW");
  await expect(studio.kept.getByRole("button", { name: "Open it" })).toHaveAttribute("aria-disabled", "true");
  const saving = studio.page.waitForEvent("download");
  await studio.kept.getByRole("button", { name: "Save it to a file" }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe("LATER.dqmj1-song.json");
  expect(await readFile(await download.path(), "utf8")).toContain('"version":9');
  await studio.kept.getByRole("button", { name: "Delete it" }).click();
  await studio.page.getByRole("button", { name: "Go back" }).click();
  await studio.stores("LATER", "NEW");
  await studio.kept.getByRole("button", { name: "Delete it" }).click();
  await expect(studio.page.locator("#delete-dialog")).toContainText("“LATER”");
  await studio.page.getByRole("button", { name: "Delete for good" }).click();
  await expect(studio.kept).toBeHidden();
  await studio.stores("NEW");
});

const REFUSALS: readonly (readonly [name: string, refuse: () => void, cause: string])[] = [
  ["refuses a write", () => { IDBObjectStore.prototype.put = () => { throw new DOMException("no space", "QuotaExceededError"); }; }, "QuotaExceededError: no space"],
  ["gives up a write that it accepted", () => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...given) {
      const request = put.apply(this, given);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    IDBTransaction.prototype.commit = () => undefined;
  }, "gave up a change"],
  ["never answers", () => { IDBFactory.prototype.open = () => new EventTarget() as IDBOpenDBRequest; }, "the browser storage does not answer"],
  ["does not open", () => { IDBFactory.prototype.open = () => { throw new DOMException("not allowed", "SecurityError"); }; }, "SecurityError: not allowed"],
];

for (const [name, refuse, cause] of REFUSALS) {
  test(`a storage that ${name} is told, and the page asks before it closes`, async ({ studio, tab }) => {
    await studio.page.addInitScript(refuse);
    await studio.open();
    await studio.page.locator("#title").fill("AT RISK");
    await studio.page.keyboard.press("Enter");
    await expect(studio.kept).toContainText("This browser cannot keep your song", { timeout: 10_000 });
    await expect(studio.kept).toContainText(cause);
    const asked = studio.page.waitForEvent("dialog");
    await studio.page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    const saving = studio.page.waitForEvent("download");
    await studio.kept.getByRole("button", { name: "Save the project" }).click();
    expect((await saving).suggestedFilename()).toBe("AT RISK.dqmj1-song.json");
    await studio.page.close({ runBeforeUnload: true });
    const next = await tab();
    await next.open();
    expect(await next.title()).toBe("New song");
  });
}

test("a message closes, and does not hide the song that is offered", async ({ studio, tab }) => {
  await work(studio, "FIRST");
  const second = await tab();
  await second.open();
  await second.rename("SECOND");
  await second.stores("FIRST", "SECOND");
  await studio.page.close();
  await second.page.reload();
  await second.ready();
  await expect(second.kept).toContainText("“FIRST”");
  await second.request("view.set", { setting: "volume", setting_value: 60_000, settings: true });
  await second.page.locator("#set-setting").click();
  await expect(second.notice).toContainText("This value is out of range.");
  await expect(second.kept.getByRole("button", { name: "Open it" })).toBeVisible();
  await second.notice.getByRole("button", { name: "Close the message" }).click();
  await expect(second.notice).toBeHidden();
  await second.kept.getByRole("button", { name: "Later" }).click();
  await expect(second.kept).toBeHidden();
  await second.stores("FIRST", "SECOND");
});
