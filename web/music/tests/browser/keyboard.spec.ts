import type { Song, Transport } from "../../src/engine/contract.ts";
import type { View } from "../../src/view/view.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const trackName = async (studio: StudioPage): Promise<string | undefined> => (await studio.request<Song>("song.get")).tracks[0]?.name;

async function rename(studio: StudioPage, typed: string, last: string): Promise<void> {
  await studio.page.locator(".track .opener").first().focus();
  await studio.page.keyboard.press("Enter");
  await expect(studio.page.locator("#rename-track")).toBeFocused();
  await studio.page.keyboard.press("Enter");
  await expect(studio.page.locator(".track input")).toBeFocused();
  if (typed !== "") await studio.page.keyboard.type(typed);
  await studio.page.keyboard.press(last);
  await studio.drawn();
}

test("Escape gives a name up, Enter keeps it, and both give the focus back to the track", async ({ studio }) => {
  await studio.open();
  for (const [typed, last, expected] of [["Given up", "Escape", "Track 1"], ["Kept", "Enter", "Kept"], ["Given up", "Escape", "Kept"], ["", "Enter", "Kept"], ["", "Escape", "Kept"]] as const) {
    await rename(studio, typed, last);
    expect(await trackName(studio)).toBe(expected);
    await expect(studio.page.locator(".track input")).toBeHidden();
    await expect(studio.page.locator(".track .track-name")).toBeFocused();
    await expect(studio.page.locator(".track .track-name")).toHaveText(expected);
  }
  await studio.page.locator(".track .track-name").dblclick();
  await expect(studio.page.locator(".track input")).toBeFocused();
  await studio.page.keyboard.type("Left");
  await studio.page.locator("#note-grid").focus();
  await expect(studio.page.locator(".track input")).toBeHidden();
  expect(await trackName(studio)).toBe("Left");
});

test("a dialog gives the focus back to what opened it", async ({ studio }) => {
  await studio.open();
  const { keyboard } = studio.page;
  for (const [opener, item, dialog] of [["#menu-project", "#new-song", "#new-dialog"], ["#menu-project", "#show-export", "#export-dialog"], ["#show-help", "", "#help-dialog"]] as const) {
    for (const closing of ["Escape", "Enter"]) {
      await studio.page.locator(opener).focus();
      await keyboard.press("Enter");
      if (item !== "") {
        await expect(studio.page.locator("#menu-project-panel")).toBeVisible();
        await studio.page.locator(item).focus();
        await keyboard.press("Enter");
      }
      await expect(studio.page.locator(dialog)).toBeVisible();
      if (closing === "Enter") await studio.page.locator(`${dialog} [data-action=close]`).focus();
      await keyboard.press(closing);
      await expect(studio.page.locator(dialog)).toBeHidden();
      await expect(studio.page.locator(opener)).toBeFocused();
    }
  }
});

test("removing a track leaves the focus on its neighbor", async ({ studio }) => {
  await studio.open();
  await studio.request("track.add", { name: "Second", program: 0 });
  await expect(studio.page.locator(".track")).toHaveCount(2);
  for (const left of [1, 0]) {
    await studio.page.locator(".track .opener").last().focus();
    await studio.page.keyboard.press("Enter");
    await expect(studio.page.locator("#rename-track")).toBeFocused();
    await studio.page.keyboard.press("End");
    await studio.page.keyboard.press("Enter");
    await expect(studio.page.locator(".track")).toHaveCount(left);
    await expect(left > 0 ? studio.page.locator(".track .opener") : studio.page.locator("#add-track")).toBeFocused();
  }
});

test("the keyboard moves the cursor, keeps it in view, and plays from it", async ({ studio }) => {
  await studio.open();
  const { keyboard } = studio.page;
  const grid = studio.page.locator("#note-grid");
  const inView = async (): Promise<void> => {
    await studio.drawn();
    const { cursor_at, cursor_key, left, top, step_width, key_height } = await studio.request<View>("view.get");
    const { width, height } = await grid.evaluate((canvas) => ({ width: canvas.clientWidth, height: canvas.clientHeight }));
    const [x, y] = [(cursor_at - left) * step_width, (top - cursor_key - 1) * key_height];
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThan(width);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + key_height).toBeLessThanOrEqual(height + 0.01);
  };
  await grid.focus();
  await keyboard.press("Enter");
  await keyboard.press("Escape");
  for (const [key, times] of [["ArrowRight", 90], ["ArrowDown", 60], ["ArrowUp", 100], ["ArrowLeft", 40], ["End", 1], ["Home", 1], ["ArrowRight", 8]] as const) {
    for (let turn = 0; turn < times; turn += 1) await keyboard.press(key);
    await inView();
  }
  const { cursor_at } = await studio.request<View>("view.get");
  expect(cursor_at).toBe(96);
  await keyboard.press("Shift+Space");
  const { state, at } = await studio.request<Transport>("transport.status");
  expect(state).toBe("playing");
  expect(at).toBeGreaterThanOrEqual(cursor_at);
  await studio.request("transport.stop");
  await studio.page.locator("#menu-more").click();
  await studio.page.locator("#play-here").click();
  expect((await studio.request<Transport>("transport.status")).at).toBeGreaterThanOrEqual(cursor_at);
});
