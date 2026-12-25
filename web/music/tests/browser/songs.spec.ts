import { readFile } from "node:fs/promises";
import { TEXTS } from "../../locales/index.ts";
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
  await next.writesAfter(() => next.open());
  expect(await unsaved()).toEqual([true]);
  await next.request("file.save", { kind: "project" });
  await expect.poll(unsaved).toEqual([false]);
});

test("a page that waits for the ROM and closes leaves the song alone", async ({ studio, tab }) => {
  await work(studio, "MINE");
  await studio.quit();
  const release = await studio.holdRomLock();
  const waiting = await tab();
  await waiting.page.clock.install();
  await waiting.start();
  await waiting.page.clock.runFor(5_000);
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
  await studio.writesAfter(() => studio.page.reload().then(() => studio.ready()));
  await second.writesAfter(() => second.page.reload().then(() => second.ready()));
  expect([await studio.title(), await second.title()]).toEqual(["FIRST", "SECOND"]);
  await second.rename("SECOND, LAST CHANGED");
  await second.stores("FIRST", "SECOND, LAST CHANGED");
  await second.page.close();
  await studio.page.reload();
  await studio.ready();
  expect(await studio.title()).toBe("FIRST");
  await expect(studio.kept).toContainText("“SECOND, LAST CHANGED”");
});

test("a tab waits for the page that it replaces to give its song back", async ({ studio, tab }) => {
  await work(studio, "MINE");
  const [{ id = "" } = {}] = await studio.stored();
  await studio.quit();
  const other = await tab();
  await other.quit();
  const release = await other.holdLock(`playdqmj1-music.song.${id}`);
  await studio.start();
  await expect.poll(() => other.page.evaluate(async (name) => (await navigator.locks.query()).pending?.some((lock) => lock.name === name), `playdqmj1-music.song.${id}`)).toBe(true);
  await release();
  await studio.ready();
  expect(await studio.title()).toBe("MINE");
});

const LASTING: readonly (readonly [name: string, answer: boolean | null, calls: number])[] = [["grants", true, 1], ["refuses", false, 1], ["does not know", null, 0]];

for (const [name, answer, calls] of LASTING) {
  test(`a browser that ${name} a lasting storage is asked at the first change only, and stops nothing`, async ({ studio }) => {
    await studio.page.addInitScript((granted) => {
      const asked = { calls: 0 };
      Object.assign(window, { asked });
      StorageManager.prototype.persisted = async () => false;
      if (granted === null) Reflect.deleteProperty(StorageManager.prototype, "persist");
      else StorageManager.prototype.persist = async () => { asked.calls += 1; return granted; };
    }, answer);
    const asked = (): Promise<number> => studio.page.evaluate(() => (window as unknown as { asked: { calls: number } }).asked.calls);
    await studio.open();
    await studio.quit();
    await studio.writesAfter(async () => {
      await studio.open();
      await studio.request("song.new", { title: "OPENED", bank: { source: "console" } });
    });
    expect(await asked()).toBe(0);
    for (const title of ["ONE", "TWO"]) {
      await studio.rename(title);
      await studio.stores(title);
      expect(await asked()).toBe(calls);
    }
    await expect(studio.notice).toBeHidden();
    await expect(studio.kept).toBeHidden();
  });
}

test("a storage that the browser closes is opened again", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const { transaction } = IDBDatabase.prototype;
    IDBDatabase.prototype.transaction = function (...given) {
      if (!("database" in window)) Object.assign(window, { database: this });
      return transaction.apply(this, given);
    };
  });
  await work(studio, "BEFORE");
  await studio.page.evaluate(() => {
    const { database } = window as unknown as { database: IDBDatabase };
    database.close();
    database.dispatchEvent(new Event("close"));
  });
  await studio.rename("AFTER");
  await studio.stores("AFTER");
  await expect(studio.kept).toBeHidden();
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
  await next.quit();
  await next.writesAfter(() => next.open());
  expect(await next.title()).toBe("THREE");
  await next.rename("FOUR");
  await next.quit();
  await next.stores("FOUR");
});

test("a song that cannot be read is left whole, saved as a file, and deleted only when asked", async ({ studio }) => {
  await work(studio, "LATER");
  await studio.quit();
  await studio.damage();
  await studio.open();
  await expect(studio.kept).toContainText("“LATER” was saved by another version of this page, which cannot open it. You can still save it to a file.");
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

test("a project of another version is refused with its cause, in each language", async ({ studio }) => {
  for (const [path, { errors }] of [["", TEXTS.en], ["fr/", TEXTS.fr], ["ja/", TEXTS.ja]] as const) {
    await studio.open(path);
    const project = Buffer.from('{"format":"playdqmj1-song","version":1}');
    await studio.page.setInputFiles("#project-input", { name: "older.json", mimeType: "application/json", buffer: project });
    await expect(studio.page.locator("#notice-text")).toHaveText(errors.other_version);
  }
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

function answersOnlyOnceWoken(): void {
  const { transaction } = IDBDatabase.prototype;
  const { promise, resolve } = Promise.withResolvers<void>();
  Object.assign(window, { wake: resolve });
  const { addEventListener } = IDBTransaction.prototype;
  IDBDatabase.prototype.transaction = function (...given) {
    const made = transaction.apply(this, given);
    made.addEventListener = (type: string, listener: never) => addEventListener.call(made, type, (event) => void promise.then(() => (listener as (event: Event) => void)(event)));
    return made;
  };
}

test("a storage that wakes late gives the song back, and takes its warning away", async ({ studio, tab }) => {
  await work(studio, "MINE");
  await studio.page.close();
  const next = await tab();
  await next.page.addInitScript(answersOnlyOnceWoken);
  await next.start();
  await expect(next.kept).toContainText("the browser storage does not answer", { timeout: 10_000 });
  await next.ready();
  expect(await next.title()).toBe("New song");
  await next.page.evaluate(() => (window as unknown as { wake: () => void }).wake());
  await expect.poll(() => next.title()).toBe("MINE");
  await expect(next.kept).toBeHidden();
});

for (const inHand of ["a title", "a drag"]) {
  test(`a storage that wakes late leaves ${inHand} in hand, and offers the song`, async ({ studio, tab }) => {
    await work(studio, "MINE");
    await studio.page.close();
    const next = await tab();
    await next.page.addInitScript(answersOnlyOnceWoken);
    await next.start();
    await expect(next.kept).toContainText("the browser storage does not answer", { timeout: 10_000 });
    await next.ready();
    const grid = await next.page.locator("#note-grid").boundingBox();
    if (!grid) throw new Error("no grid");
    if (inHand === "a title") {
      await next.page.locator("#title").fill("MY NEW IDEA");
    } else {
      await next.page.mouse.move(grid.x + 60, grid.y + 60);
      await next.page.mouse.down();
    }
    await next.page.evaluate(() => (window as unknown as { wake: () => void }).wake());
    await expect(next.kept).toContainText("“MINE”");
    expect(await next.title()).toBe("New song");
    if (inHand === "a title") await next.page.keyboard.press("Enter");
    else await next.page.mouse.up();
    await next.stores("MINE", inHand === "a title" ? "MY NEW IDEA" : "New song");
    await expect(next.kept).toContainText("“MINE”");
  });
}

test("a database of another version is made again, and keeps the songs", async ({ studio }) => {
  await studio.quit();
  await studio.page.evaluate(() => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open("playdqmj1-music", 1);
    opening.onupgradeneeded = () => { for (const name of ["projects", "older"]) opening.result.createObjectStore(name); };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      opening.result.close();
      resolve();
    };
  }));
  const told: string[] = [];
  studio.page.on("console", (message) => told.push(message.text()));
  const erased = "the browser storage of version 1 is erased, with the songs that it kept";
  await work(studio, "AFTER");
  await expect(studio.kept).toBeHidden();
  expect(told).toContain(erased);
  told.length = 0;
  await studio.page.reload();
  await studio.ready();
  expect(await studio.title()).toBe("AFTER");
  expect(told).not.toContain(erased);
});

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
