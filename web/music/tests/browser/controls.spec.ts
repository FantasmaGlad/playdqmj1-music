import { TEXTS } from "../../locales/index.ts";
import type { Song } from "../../src/engine/contract.ts";
import { syntheticRom } from "./rom.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

const drawnTimes = (studio: StudioPage): Promise<Record<string, number>> => studio.page.evaluate(() => ({ ...(window as unknown as { drawn: Record<string, number> }).drawn }));

test("a menu closes with Escape wherever it was clicked, and gives the focus back", async ({ studio }) => {
  await studio.open();
  for (const [name, inside] of [["sound", ".caption"], ["more", "hr"], ["project", "hr"]] as const) {
    const [opener, panel] = [studio.page.locator(`#menu-${name}`), studio.page.locator(`#menu-${name}-panel`)];
    await opener.click();
    await expect(panel).toBeVisible();
    await panel.locator(inside).first().click();
    await studio.page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
  }
});

test("a button that is off does nothing", async ({ studio }) => {
  await studio.open();
  await studio.page.locator("#menu-project").click();
  await expect(studio.page.locator("#menu-project-panel")).toBeVisible();
  const forget = studio.page.locator("#forget-rom");
  await expect(forget).toHaveAttribute("aria-disabled", "true");
  await forget.click({ force: true });
  await studio.drawn();
  await expect(studio.notice).toBeHidden();
  await expect(studio.page.locator("#menu-project-panel")).toBeVisible();
});

test("a value that a field refuses is told with its limits, and changes nothing", async ({ studio }) => {
  await studio.open();
  for (const [id, typed, kept, message] of [
    ["#tempo", "1200", "120", "Tempo: from 1 to 999, in steps of 1."],
    ["#tempo", "0", "120", "Tempo: from 1 to 999, in steps of 1."],
    ["#velocity", "128", "100", "Strength: from 1 to 127, in steps of 1."],
  ] as const) {
    await studio.page.locator(id).fill(typed);
    await studio.page.keyboard.press("Enter");
    await expect(studio.notice).toContainText(message);
    await expect(studio.page.locator(id)).toHaveValue(kept);
    await studio.notice.getByRole("button", { name: "Close the message" }).click();
    await expect(studio.notice).toBeHidden();
  }
  expect((await studio.request<Song>("song.get")).tempos).toEqual([{ at: 0, bpm: 120, written: false }]);
  await studio.page.locator("#tempo").fill("140");
  await studio.page.keyboard.press("Enter");
  await expect.poll(async () => (await studio.request<Song>("song.get")).tempos[0]?.bpm).toBe(140);
  await expect(studio.notice).toBeHidden();
});

test("the arrows walk through a bar, which is one stop of the Tab key", async ({ studio }) => {
  await studio.open();
  const { keyboard } = studio.page;
  await studio.page.locator("#to-start").focus();
  for (const [key, id] of [["ArrowRight", "play"], ["ArrowRight", "stop"], ["ArrowLeft", "play"], ["Home", "to-start"], ["ArrowLeft", "loop"], ["ArrowRight", "to-start"], ["End", "loop"]] as const) {
    await keyboard.press(key);
    expect(await studio.focused(), key).toBe(id);
  }
  await keyboard.press("Shift+Tab");
  await keyboard.press("Tab");
  expect(await studio.focused()).toBe("loop");
});

test("a control reached by the keyboard shows the focus", async ({ studio }) => {
  await studio.open();
  for (let turn = 0; turn < 12; turn += 1) {
    await studio.page.keyboard.press("Tab");
    const { id, outline } = await studio.page.evaluate(() => {
      const element = document.activeElement ?? document.body;
      const { outlineStyle, outlineWidth } = getComputedStyle(element);
      return { id: element.id, outline: outlineStyle === "none" ? 0 : Number.parseFloat(outlineWidth) };
    });
    expect(outline, id).toBeGreaterThanOrEqual(2);
  }
});

test("the split leaves room for the tracks and for the notes", async ({ studio }) => {
  await studio.open();
  const split = studio.page.locator("#split");
  const heights = (): Promise<[number, number, number, number]> => studio.page.evaluate(() => {
    const [tracks, roll, bar] = ["tracks", "roll", "split"].map((id) => document.getElementById(id)) as [HTMLElement, HTMLElement, HTMLElement];
    return [tracks.clientHeight, roll.clientHeight, Number(bar.getAttribute("aria-valuenow")), Number(bar.getAttribute("aria-valuemax"))];
  });
  await split.focus();
  for (const [key, times] of [["ArrowDown", 60], ["ArrowUp", 60]] as const) {
    for (let turn = 0; turn < times; turn += 1) {
      await studio.page.keyboard.press(key);
      await studio.drawn();
      const [tracks, roll, now, most] = await heights();
      expect(tracks).toBeGreaterThanOrEqual(42);
      expect(roll).toBeGreaterThanOrEqual(260);
      expect(now).toBeLessThanOrEqual(most);
    }
  }
  expect((await heights())[0]).toBe(42);
});

test("the list shows the kind and the name that are asked", async ({ studio }) => {
  await studio.open();
  await studio.chooseRom(syntheticRom(64));
  const [rows, none] = [studio.page.locator("#song-list li"), studio.page.locator("#song-none")];
  for (const [kind, search, count] of [["music", "", 1], ["effect", "", 0], ["all", "", 1], ["all", "sequ", 1], ["all", "nothing", 0]] as const) {
    await studio.page.locator("#songs-kind").selectOption(kind);
    await studio.page.locator("#songs-search").fill(search);
    await expect(rows).toHaveCount(count);
    await expect(none).toBeVisible({ visible: count === 0 });
  }
});

test("the foot of the page says what the console plays, and what it drops", async ({ studio }) => {
  await studio.open();
  const lost = studio.page.locator("#budget-lost");
  await expect(lost).toHaveText("Every note plays here.");
  await expect(lost).not.toHaveClass(/alert/);
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: Array.from({ length: 40 }, (_, index) => ({ at: 0, key: 40 + index, velocity: 100, length: 96 })) });
  await expect(lost).toHaveText(/^Your changes make the console drop \d+ notes\.$/);
  await expect(lost).toHaveClass(/alert/);
});

test("the foot of the page does not vouch for a song that is checked in part", async ({ studio }) => {
  await studio.open();
  const [lost, truncated] = [studio.page.locator("#budget-lost"), studio.page.locator("#budget-truncated")];
  await expect(lost).toHaveText(TEXTS.en.budget.fits);
  const [track] = (await studio.request<Song>("song.get")).tracks;
  await studio.request("track.update", { track: track?.id, steps: 96_000 });
  await expect(truncated).toHaveText(TEXTS.en.budget.truncated);
  await expect(lost).toBeEmpty();
});

test("the foot of the page says that the console stops a song, until its settings are fewer", async ({ studio }) => {
  for (const [path, { budget }] of [["", TEXTS.en], ["fr/", TEXTS.fr], ["ja/", TEXTS.ja]] as const) {
    await studio.open(path);
    const [halted, lost] = [studio.page.locator("#budget-halted"), studio.page.locator("#budget-lost")];
    const saved = await studio.request<{ file: string }>("song.save");
    const song = JSON.parse(saved.file) as { tracks: [{ events: object[] }] };
    await expect(lost).toHaveText(budget.fits);
    await expect(halted).toBeEmpty();
    song.tracks[0].events.push(...Array.from({ length: 6_000 }, () => ({ at: 0, name: "pan", value: 64 })));
    await studio.request("song.open", { file: JSON.stringify(song) });
    await expect(halted).toHaveText(budget.halted);
    await expect(halted).toHaveClass("alert");
    await expect(lost).toBeEmpty();
    await studio.request("song.open", saved);
    await expect(halted).toBeEmpty();
    await expect(lost).toHaveText(budget.fits);
  }
});

test("a menu, a tool or a search draws nothing again", async ({ studio }) => {
  await studio.page.addInitScript(() => {
    const drawn: Record<string, number> = {};
    Object.assign(window, { drawn });
    const { setTransform } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.setTransform = function (this: CanvasRenderingContext2D, ...given: [never]) {
      drawn[this.canvas.id] = (drawn[this.canvas.id] ?? 0) + 1;
      setTransform.apply(this, given);
    } as never;
  });
  await studio.open();
  await expect(studio.page.locator("#budget-lost")).not.toBeEmpty();
  await studio.drawn();
  const before = await drawnTimes(studio);
  expect(before["note-grid"]).toBeGreaterThan(0);
  for (const change of [{ menu: "sound" }, { menu: "none" }, { dialog: "help" }, { dialog: "none" }, { tool: "select" }, { songs_search: "a" }]) {
    await studio.request("view.set", change);
    await studio.drawn();
  }
  expect(await drawnTimes(studio)).toEqual(before);
  await studio.request("view.set", { left: 24 });
  await studio.drawn();
  expect((await drawnTimes(studio))["note-grid"]).toBe((before["note-grid"] ?? 0) + 1);
});

test("every drawing is painted again when the screen has other points", async ({ studio }) => {
  await studio.open();
  await studio.request("view.set", { settings: true });
  await studio.drawn();
  await studio.page.evaluate(() => {
    Object.defineProperty(window, "devicePixelRatio", { value: devicePixelRatio + 1, configurable: true });
    window.dispatchEvent(new Event("resize"));
  });
  await studio.drawn();
  const blank = await studio.page.evaluate(() => [...document.querySelectorAll("canvas")].filter((canvas) => {
    const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    return canvas.width !== Math.round(canvas.clientWidth * devicePixelRatio) || data[3] !== 255 || data[data.length - 1] !== 255;
  }).map(({ id }) => id));
  expect(blank).toEqual([]);
});

test("Escape closes the name of a button that the pointer is on", async ({ studio }) => {
  await studio.open();
  await studio.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await studio.page.locator("#loop").hover();
  await expect(studio.page.locator("#tip")).toBeVisible();
  await studio.page.keyboard.press("Escape");
  await expect(studio.page.locator("#tip")).toBeHidden();
});

test("a screen reader finds the title at any width, and the places of the messages before they speak", async ({ studio }) => {
  await studio.open();
  for (const width of [1_600, 1_200, 390]) {
    await studio.page.setViewportSize({ width, height: 800 });
    await expect(studio.page.getByRole("heading", { level: 1, name: "PlayDQMJ1 Music" })).toHaveCount(1);
  }
  await expect(studio.page.getByRole("status").filter({ hasNotText: /./ }).and(studio.page.locator("p"))).toHaveCount(2);
});
