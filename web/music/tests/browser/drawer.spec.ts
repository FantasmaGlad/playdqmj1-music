import { syntheticRom } from "./rom.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const PHONE = { width: 390, height: 844 };
const isMoving = (studio: StudioPage): Promise<boolean> => studio.page.evaluate(() => document.getAnimations().length > 0);

test("the tab opens and closes the songs of the game, by the pointer and by the keyboard", async ({ studio }) => {
  for (const [path, name] of [["", "Songs of the game"], ["fr/", "Musiques du jeu"], ["ja/", "ゲームの曲"]] as const) {
    await studio.open(path);
    const [tab, songs] = [studio.page.getByRole("button", { name, exact: true }), studio.page.locator("#songs")];
    await expect(tab).toHaveAttribute("aria-controls", "songs");
    for (const [press, isOpen] of [["click", false], ["click", true], ["Enter", false], ["Space", true]] as const) {
      if (press === "click") await tab.click();
      else {
        for (const key of ["Shift+Tab", "Tab"]) await studio.page.keyboard.press(key);
        await expect(tab).toBeFocused();
        await studio.page.keyboard.press(press);
      }
      await expect(tab).toHaveAttribute("aria-expanded", String(isOpen));
      await expect(songs).toBeVisible({ visible: isOpen });
      await expect(tab).toBeInViewport({ ratio: 1 });
    }
  }
});

test("the next visit finds the songs as they were left, on a large and on a small screen", async ({ studio }) => {
  for (const [size, first] of [[{ width: 1_440, height: 900 }, true], [PHONE, false]] as const) {
    await studio.page.setViewportSize(size);
    await studio.open();
    const songs = studio.page.locator("#songs");
    await expect(songs).toBeVisible({ visible: first });
    for (const isOpen of [!first, first]) {
      await studio.page.locator("#show-songs").click();
      await expect(songs).toBeVisible({ visible: isOpen });
      await studio.page.reload();
      await studio.ready();
      await studio.drawn();
      await expect(songs).toBeVisible({ visible: isOpen });
    }
    await studio.page.evaluate(() => localStorage.clear());
  }
});

test("a browser that keeps nothing opens the page all the same", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const refuse = (): never => { throw new DOMException("not allowed", "SecurityError"); };
    Object.assign(Storage.prototype, { getItem: refuse, setItem: refuse });
  });
  await studio.open();
  await studio.page.locator("#show-songs").click();
  await expect(studio.page.locator("#songs")).toBeHidden();
});

test("on a phone the songs slide over the tracks, which wait, and leave with Escape or a touch beside them", async ({ studio }) => {
  await studio.page.setViewportSize(PHONE);
  await studio.open();
  await studio.chooseRom(syntheticRom(64));
  const [tab, songs, tracks] = ["#show-songs", "#songs", "#tracks"].map((id) => studio.page.locator(id)) as [ReturnType<typeof studio.page.locator>, ReturnType<typeof studio.page.locator>, ReturnType<typeof studio.page.locator>];
  const place = await tracks.boundingBox();
  for (const leave of ["Escape", "beside", "tab"]) {
    await tab.click();
    await expect(songs).toBeVisible();
    await expect.poll(() => isMoving(studio)).toBe(false);
    expect(await tracks.boundingBox()).toEqual(place);
    expect((await songs.boundingBox())?.x).toBe(0);
    expect((await tab.boundingBox())?.x).toBe((await songs.boundingBox())?.width);
    await expect(tracks).toHaveJSProperty("inert", true);
    await studio.page.locator("#songs-search").focus();
    if (leave === "Escape") await studio.page.keyboard.press("Escape");
    else if (leave === "tab") await tab.click();
    else await studio.page.mouse.click(380, (place?.y ?? 0) + 60);
    await expect(songs).toBeHidden();
    await expect(tracks).toHaveJSProperty("inert", false);
    if (leave === "Escape") await expect(tab).toBeFocused();
  }
  await tab.click();
  await expect(tracks).toHaveJSProperty("inert", true);
  await studio.page.setViewportSize({ width: 1_440, height: 900 });
  await expect(tracks).toHaveJSProperty("inert", false);
  await expect(songs).toBeVisible();
});

test("on a phone the keyboard goes into the songs that it opens, and Escape brings it back to the tab", async ({ studio }) => {
  await studio.page.setViewportSize(PHONE);
  await studio.open();
  const [tab, songs] = [studio.page.locator("#show-songs"), studio.page.locator("#songs")];
  for (const back of [false, true]) {
    await tab.focus();
    await studio.page.keyboard.press("Enter");
    await expect(songs).toBeVisible();
    await expect(studio.page.locator("#songs-title")).toBeFocused();
    await studio.page.keyboard.press("Tab");
    await expect(studio.page.locator("#invite-choose-rom")).toBeFocused();
    if (back) await tab.focus();
    await studio.page.keyboard.press("Escape");
    await expect(songs).toBeHidden();
    await expect(tab).toBeFocused();
  }
  await studio.request("view.set", { songs: true });
  await expect(songs).toBeVisible();
  await studio.request("view.set", { songs: false });
  await studio.page.locator("#title").focus();
  await studio.request("view.set", { songs: true });
  await expect(songs).toBeVisible();
  await expect(studio.page.locator("#title")).toBeFocused();
});

test("the songs slide, unless the visitor refuses what moves", async ({ studio }) => {
  await studio.page.setViewportSize(PHONE);
  const slides = async (): Promise<number> => {
    await studio.open();
    return studio.page.evaluate(() => new Promise<number>((resolve) => {
      document.getElementById("show-songs")?.click();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.getAnimations().length)));
    }));
  };
  expect(await slides()).toBeGreaterThan(0);
  await studio.page.evaluate(() => localStorage.clear());
  await studio.page.emulateMedia({ reducedMotion: "reduce" });
  expect(await slides()).toBe(0);
});
