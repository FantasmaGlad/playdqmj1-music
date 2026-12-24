import type { Locator } from "@playwright/test";
import type { Song, Transport } from "../../src/engine/contract.ts";
import type { View } from "../../src/view/view.ts";
import { syntheticRom } from "./rom.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const SCREENS = [{ width: 2_560, height: 1_440 }, { width: 1_440, height: 900 }, { width: 1_024, height: 768 }, { width: 390, height: 844 }] as const;
const view = (studio: StudioPage): Promise<View> => studio.request<View>("view.get");
const pageTop = (studio: StudioPage): Promise<number> => studio.page.evaluate(() => scrollY);
const box = async (part: Locator) => (await part.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

async function longSong(studio: StudioPage): Promise<void> {
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: Array.from({ length: 200 }, (_, index) => ({ at: index * 48, key: 40 + (index % 40), velocity: 100, length: 24 })) });
  for (let index = 2; index <= 16; index += 1) await studio.request("track.add", { name: `Track ${index}`, program: 0 });
  await studio.request("view.set", { left: 960 });
  await studio.drawn();
}

async function drag(studio: StudioPage, id: string, { x, y }: { x: number; y: number }, by: { x: number; y: number }): Promise<void> {
  const { mouse } = studio.page;
  const place = await box(studio.page.locator(id));
  await mouse.move(place.x + x, place.y + y);
  await mouse.down();
  await mouse.move(place.x + x + by.x, place.y + y + by.y, { steps: 5 });
  await mouse.up();
  await studio.drawn();
}

for (const path of ["", "fr/", "ja/"]) {
  test(`no scroll bar shows on the page /${path}, in its lists, its menus and its help`, async ({ studio }) => {
    await studio.open(path);
    await longSong(studio);
    for (const size of SCREENS) {
      await studio.page.setViewportSize(size);
      for (const change of [{ menu: "none", dialog: "help" }, { dialog: "none", menu: "more" }, { menu: "none" }]) {
        await studio.request("view.set", change);
        await studio.drawn();
        const shown = await studio.page.evaluate(() => {
          const barred = [...document.querySelectorAll("*")].filter((each) => getComputedStyle(each).scrollbarWidth !== "none").map(({ localName }) => localName);
          const sliders = [...document.querySelectorAll<HTMLElement>("input[type=range]")].filter((each) => each.checkVisibility({ opacityProperty: true })).map(({ id }) => id);
          return [...new Set(barred), ...sliders.filter((id) => id !== "volume")];
        });
        expect(shown, JSON.stringify([size, change])).toEqual([]);
      }
    }
  });
}

test("a list that is cut fades on the side that goes on, and the wheel and the keyboard reach its end", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  const tracks = studio.page.locator("#tracks");
  await expect(tracks).toHaveAttribute("data-cut", "below");
  expect(await tracks.evaluate((each) => getComputedStyle(each).maskImage)).toContain("calc(100% - 20px)");
  await tracks.hover();
  await studio.page.mouse.wheel(0, 200);
  await expect(tracks).toHaveAttribute("data-cut", "above below");
  await studio.page.locator(".track .opener").last().focus();
  await expect(studio.page.locator(".track .opener").last()).toBeInViewport();
  await studio.page.locator("#add-track").focus();
  await expect(tracks).toHaveAttribute("data-cut", "above");
  expect(await pageTop(studio)).toBe(0);
});

async function swipeUp(studio: StudioPage, { x, y }: { x: number; y: number }, by: number): Promise<void> {
  const input = await studio.page.context().newCDPSession(studio.page);
  for (const moved of [0, 40, 80, 120, 160, by]) {
    await input.send("Input.dispatchTouchEvent", { type: moved === 0 ? "touchStart" : "touchMove", touchPoints: [{ x, y: y - moved }] });
  }
  await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

for (const width of [390, 800]) {
  test(`the page of a screen of ${width} pixels scrolls from the tracks, with the wheel and with a finger`, async ({ browserName, studio }) => {
    await studio.page.setViewportSize({ width, height: 844 });
    await studio.open();
    await longSong(studio);
    for (const hand of browserName === "chromium" ? ["wheel", "finger"] : ["wheel"]) {
      await studio.quit();
      await studio.open();
      await expect(studio.page.locator(".track")).toHaveCount(16);
      await studio.drawn();
      const name = await box(studio.page.locator(".track-name").nth(8));
      const place = { x: name.x + 20, y: name.y + 10 };
      await studio.page.mouse.move(place.x, place.y);
      if (hand === "wheel") await studio.page.mouse.wheel(0, 200);
      else await swipeUp(studio, place, 200);
      await expect.poll(() => pageTop(studio), hand).toBeGreaterThan(100);
    }
  });
}

test("the page scrolls from a list that has nothing more to show", async ({ studio }) => {
  await studio.page.setViewportSize({ width: 1_440, height: 900 });
  await studio.open();
  await expect(studio.page.locator("#tracks")).toHaveAttribute("data-cut", "");
  await studio.page.locator("#track-list").hover();
  await studio.page.mouse.wheel(0, 200);
  await expect.poll(() => pageTop(studio)).toBeGreaterThan(100);
});

test("the notes fade on each side that goes on, and on no other", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  const grid = studio.page.locator("#note-grid");
  const faded = (): Promise<Record<string, number>> => grid.evaluate((canvas) => {
    const style = getComputedStyle(canvas);
    return Object.fromEntries(["above", "below", "before", "after"].map((side) => [side, Number.parseFloat(style.getPropertyValue(`--${side}`))]));
  });
  const all = await faded();
  for (const [side, size] of Object.entries(all)) expect(size, side).toBeGreaterThan(0);
  await studio.request("view.set", { left: 0, top: 128 });
  await studio.drawn();
  expect(await faded()).toEqual({ above: 0, below: all["below"], before: 0, after: all["after"] });
  const mask = await grid.evaluate((canvas) => getComputedStyle(canvas).maskImage);
  expect(mask).toMatch(/0(?:px|rem).*calc\(100% - (?:20px|1\.25rem)\)/);
});

test("the help is read to its end with the keyboard, and its title and its answers stay in place", async ({ studio }) => {
  await studio.page.setViewportSize({ width: 900, height: 420 });
  await studio.open();
  await studio.page.locator("#show-help").focus();
  await studio.page.keyboard.press("Enter");
  const body = studio.page.locator("#help-dialog .body");
  await expect(body).toHaveAttribute("data-cut", "below");
  await expect(body).toHaveAccessibleName("Help");
  await studio.page.keyboard.press("Tab");
  await expect(body).toBeFocused();
  for (let turn = 0; turn < 12; turn += 1) await studio.page.keyboard.press("PageDown");
  await expect(body).toHaveAttribute("data-cut", "above");
  await expect(studio.page.locator("#help-title")).toBeInViewport({ ratio: 1 });
  await expect(studio.page.locator("#close-help")).toBeInViewport({ ratio: 1 });
  await studio.page.keyboard.press("Escape");
  await studio.request("view.set", { dialog: "new" });
  await expect(studio.page.locator("#new-dialog .body")).toHaveAttribute("tabindex", "-1");
});

test("the keyboard and a screen reader scroll the notes in time and in pitch", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  for (const [name, field, shown] of [["Scroll in time", "left", "#ruler"], ["Scroll in pitch", "top", "#keys"]] as const) {
    const slider = studio.page.getByRole("slider", { name });
    await expect(slider).toHaveAttribute("aria-valuetext", /^[A-G]#?\d, bar \d+, beat \d$/);
    const [before, spoken] = [(await view(studio))[field], await slider.getAttribute("aria-valuetext")];
    await slider.focus();
    await studio.page.keyboard.press("ArrowUp");
    await studio.page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await view(studio))[field]).toBeGreaterThan(before);
    await expect(slider).not.toHaveAttribute("aria-valuetext", spoken ?? "");
    expect(await studio.page.locator(shown).evaluate((each) => getComputedStyle(each).outlineStyle)).toBe("solid");
    const higher = (await view(studio))[field];
    await studio.page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await view(studio))[field]).toBeLessThan(higher);
  }
});

test("the ruler scrolls when it is dragged, and chooses the start when it is clicked", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  await drag(studio, "#ruler", { x: 300, y: 8 }, { x: -150, y: 0 });
  const { left, step_width } = await view(studio);
  expect(left).toBeCloseTo(960 + 150 / step_width, 5);
  expect((await studio.request<Transport>("transport.status")).at).toBe(0);
  await studio.page.locator("#ruler").click({ position: { x: 90, y: 8 } });
  const { at } = await studio.request<Transport>("transport.status");
  expect(Math.abs(at - (left + 90 / step_width))).toBeLessThanOrEqual(6);
  expect((await view(studio)).cursor_at).toBe(at);
});

test("the piano scrolls when it is dragged, without a key that stays held", async ({ studio }) => {
  await studio.open();
  const { top, key_height } = await view(studio);
  await drag(studio, "#keys", { x: 20, y: 40 }, { x: 0, y: 70 });
  expect((await view(studio)).top).toBeCloseTo(top + 70 / key_height, 5);
  for (let turn = 0; turn < 4; turn += 1) await drag(studio, "#keys", { x: 20, y: 310 }, { x: 0, y: -300 });
  const { height } = await box(studio.page.locator("#note-grid"));
  expect((await view(studio)).top).toBeCloseTo(height / key_height, 1);
  await expect(studio.page.locator("#voices-count")).toHaveText("0 of 16 voices");
});

test("the frame of the overview moves with the pointer that holds it, and jumps to a click", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  const overview = await box(studio.page.locator("#overview"));
  const steps = Math.max(...(await studio.request<Song>("song.get")).tracks.map((track) => track.steps));
  const perPixel = steps / overview.width;
  const start = 960 / perPixel + 5;
  await drag(studio, "#overview", { x: start, y: 10 }, { x: 60, y: 0 });
  expect((await view(studio)).left).toBeCloseTo(960 + 60 * perPixel, 0);
  await studio.page.locator("#overview").click({ position: { x: overview.width - 40, y: 10 } });
  const { left, step_width } = await view(studio);
  const { width } = await box(studio.page.locator("#note-grid"));
  expect(left + width / step_width / 2).toBeCloseTo((overview.width - 40) * perPixel, -1);
});

test("the wheel moves the notes and never the page, up to their edges", async ({ studio }) => {
  await studio.open();
  await longSong(studio);
  for (const id of ["#note-grid", "#keys", "#ruler", "#velocity-lane"]) {
    await studio.page.locator(id).hover();
    const before = await view(studio);
    await studio.page.mouse.wheel(0, -60);
    await expect.poll(async () => (await view(studio)).top, id).toBeGreaterThan(before.top);
    for (let turn = 0; turn < 4; turn += 1) await studio.page.mouse.wheel(0, 3_000);
    await studio.drawn();
    expect(await pageTop(studio), id).toBe(0);
    await studio.request("view.set", { top: before.top });
  }
  await studio.page.locator("#note-grid").hover();
  await studio.page.keyboard.down("Shift");
  await studio.page.mouse.wheel(0, 100);
  await studio.page.keyboard.up("Shift");
  await expect.poll(async () => (await view(studio)).left).toBeGreaterThan(960);
});

test("the workshop fills the screen, and the foot of the page comes after it", async ({ studio }) => {
  for (const size of SCREENS) {
    await studio.page.setViewportSize(size);
    await studio.open();
    const [workshop, foot] = [studio.page.locator("#studio"), studio.page.locator("footer")];
    expect((await box(workshop)).height).toBeGreaterThanOrEqual(size.height);
    if (size.width > 896) expect((await box(workshop)).height).toBe(size.height);
    await expect(foot).not.toBeInViewport();
    await studio.page.locator(".budget").hover();
    await studio.page.mouse.wheel(0, 5_000);
    await expect(foot.getByRole("link", { name: "日本語" })).toBeInViewport();
    await expect(foot.getByRole("link", { name: "Report a vulnerability" })).toBeInViewport();
  }
});

test("the keys of the workshop leave the links of the foot of the page alone", async ({ studio }) => {
  await studio.page.setViewportSize({ width: 390, height: 500 });
  await studio.open();
  await studio.page.locator("footer a").first().focus();
  await expect(studio.page.locator("footer a").first()).toBeInViewport();
  const [before, cursor] = [await pageTop(studio), (await view(studio)).cursor_key];
  await studio.page.keyboard.press("ArrowDown");
  await studio.page.keyboard.press("ArrowDown");
  await expect.poll(() => pageTop(studio)).toBeGreaterThan(before);
  expect((await view(studio)).cursor_key).toBe(cursor);
});

test("two fingers scroll the notes and write none", async ({ studio }) => {
  await studio.page.addInitScript(() => { Element.prototype.setPointerCapture = () => undefined; });
  await studio.open();
  await longSong(studio);
  const before = await view(studio);
  const written = async (): Promise<number> => (await studio.request<Song>("song.get")).tracks[0]?.notes ?? 0;
  const notes = await written();
  await studio.page.locator("#note-grid").evaluate((grid) => {
    const { left, top } = grid.getBoundingClientRect();
    for (const [type, pointerId, x, y] of [["pointerdown", 1, 300, 60], ["pointerdown", 2, 360, 60], ["pointermove", 1, 200, 100], ["pointermove", 2, 260, 100], ["pointerup", 2, 260, 100], ["pointermove", 1, 0, 0], ["pointerup", 1, 0, 0]] as const) {
      grid.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: "touch", clientX: left + x, clientY: top + y, bubbles: true }));
    }
  });
  await studio.drawn();
  const after = await view(studio);
  expect(after.left).toBeCloseTo(before.left + 100 / before.step_width, 5);
  expect(after.top).toBeCloseTo(before.top + 40 / before.key_height, 5);
  expect(await written()).toBe(notes);
});

test("a finger that comes back while the other one stays writes no note", async ({ browserName, studio }) => {
  await studio.page.addInitScript(() => { Element.prototype.setPointerCapture = () => undefined; });
  await studio.open();
  await longSong(studio);
  const { x, y } = await box(studio.page.locator("#note-grid"));
  const written = async (): Promise<number> => (await studio.request<Song>("song.get")).tracks[0]?.notes ?? 0;
  const [notes, before] = [await written(), await view(studio)];
  const steps = [["down", 1, 300, 60], ["down", 2, 360, 60], ["up", 2, 360, 60], ["down", 2, 360, 60], ["move", 2, 300, 60], ["up", 2, 300, 60], ["up", 1, 300, 60]] as const;
  if (browserName === "chromium") {
    const input = await studio.page.context().newCDPSession(studio.page);
    const held = new Map<number, { x: number; y: number; id: number }>();
    for (const [type, id, left, top] of steps) {
      if (type === "up") held.delete(id);
      else held.set(id, { x: x + left, y: y + top, id });
      await input.send("Input.dispatchTouchEvent", { type: type === "down" ? "touchStart" : type === "move" ? "touchMove" : "touchEnd", touchPoints: [...held.values()] });
    }
  } else {
    await studio.page.locator("#note-grid").evaluate((grid, [given, at]) => {
      for (const [type, pointerId, left, top] of given) {
        grid.dispatchEvent(new PointerEvent(`pointer${type}`, { pointerId, pointerType: "touch", clientX: at.x + left, clientY: at.y + top, bubbles: true }));
      }
    }, [steps, { x, y }] as const);
  }
  await studio.drawn();
  expect(await written()).toBe(notes);
  expect((await view(studio)).left).toBeGreaterThan(before.left);
});

test("the page of a phone keeps its width when the songs of a ROM are listed", async ({ studio }) => {
  await studio.page.setViewportSize({ width: 390, height: 844 });
  await studio.open();
  await studio.chooseRom(syntheticRom(64));
  expect(await studio.page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
