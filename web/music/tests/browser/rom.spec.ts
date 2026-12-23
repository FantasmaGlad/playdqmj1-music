import { recordName, syntheticRom } from "./rom.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const ROM = syntheticRom();
const NO_ROM = "No ROM: the song uses the sound generators of the console.";

const holds = (studio: StudioPage, ...names: string[]): Promise<void> => expect.poll(() => studio.files()).toEqual(names);

async function visited(studio: StudioPage): Promise<void> {
  await studio.open();
  await studio.chooseRom(ROM);
  await holds(studio, recordName(ROM));
}

test("the ROM is kept, opens again, and gives its place to the next one", async ({ studio }) => {
  await visited(studio);
  await studio.page.reload();
  await studio.ready();
  await expect(studio.page.locator("#rom")).toHaveText("ROM EUR, 1 songs");
  const other = syntheticRom(2 << 20);
  await studio.chooseRom(other);
  await holds(studio, recordName(other));
});

test("a forgotten ROM leaves the browser, and the page says so", async ({ studio }) => {
  await visited(studio);
  await studio.write("dqmj1-rom.part", ROM.subarray(0, 64));
  await studio.page.locator("#menu-project").click();
  await studio.page.locator("#forget-rom").click();
  await expect(studio.notice).toContainText("This browser no longer keeps the ROM. It stays open until you close the page.");
  await expect(studio.page.locator("#rom")).toHaveText("ROM EUR, 1 songs");
  await holds(studio);
  await studio.page.reload();
  await studio.ready();
  await expect(studio.page.locator("#rom")).toHaveText(NO_ROM);
});

test("a copy that changed is removed and told", async ({ studio }) => {
  const altered = Buffer.from(ROM);
  altered.writeUInt8(altered.readUInt8(altered.length - 1) ^ 1, altered.length - 1);
  await studio.quit();
  await studio.write(recordName(ROM), altered);
  await studio.open();
  await expect(studio.notice).toContainText("does not match its SHA-256 digest");
  await expect(studio.page.locator("#rom")).toHaveText(NO_ROM);
  await holds(studio);
});

test("a copy waits for the one of another tab", async ({ studio, tab }) => {
  const other = await tab();
  await other.quit();
  await studio.open();
  const release = await other.holdRomLock();
  await studio.chooseRom(ROM);
  await studio.page.waitForTimeout(500);
  expect(await studio.files()).toEqual([]);
  await release();
  await holds(studio, recordName(ROM));
});

test("a ROM that does not fit is open, and the page says that it is not kept", async ({ studio }) => {
  await studio.page.route(/worker-.*\.js$/, async (route) => {
    const response = await route.fetch();
    const prologue = 'FileSystemSyncAccessHandle.prototype.write = () => { throw new DOMException("no space available", "QuotaExceededError"); };\n';
    await route.fulfill({ response, body: prologue + (await response.text()) });
  });
  await studio.open();
  await studio.chooseRom(ROM);
  await expect(studio.notice).toContainText("The ROM is open, but this browser could not keep it: QuotaExceededError: no space available");
  await holds(studio);
});

test("a song of the game waits for its ROM, and comes back with it", async ({ studio }) => {
  await visited(studio);
  await studio.request("song.open_game", { id: 0 });
  await studio.rename("FROM THE GAME");
  await studio.stores("FROM THE GAME");
  await studio.request("rom.forget");
  await studio.page.reload();
  await studio.ready();
  await expect(studio.kept).toContainText("“FROM THE GAME” uses the instruments of the ROM.");
  await studio.stores("FROM THE GAME");
  await studio.chooseRom(ROM);
  await expect.poll(() => studio.title()).toBe("FROM THE GAME");
  await expect(studio.kept).toBeHidden();
});
