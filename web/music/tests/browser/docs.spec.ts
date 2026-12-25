import { apiPage, EXAMPLE } from "../../docs/api-page.ts";
import { PATHS } from "../../docs/standards.ts";
import type { Api } from "../../src/api.ts";
import type { Song } from "../../src/engine/contract.ts";
import { plainText } from "../plain-text.ts";
import { syntheticRom } from "./rom.ts";
import { expect, test } from "./studio.ts";

const program = `(async () => { ${EXAMPLE}; return { bytes: sound.size, type: sound.type }; })()`;

const REFERENCE = plainText(apiPage());
const says = (...claims: string[]): void => { for (const claim of claims) expect(REFERENCE).toContain(claim); };

test("the documented script runs as it is written, before the page is ready and after", async ({ studio }) => {
  await studio.page.addInitScript(`window.early = new Promise((resolve) => { window.addEventListener("DOMContentLoaded", () => resolve(${program})); });`);
  says("The page sets window.playdqmj1Music, then dispatches the event playdqmj1music on window. This script waits for it, writes two notes and makes a WAV file of them.");
  await studio.page.goto(studio.address);
  const early = await studio.page.evaluate<{ bytes: number; type: string }>("window.early");
  expect(early.type).toBe("audio/wav");
  expect(early.bytes).toBeGreaterThan(48_000 * 4);
  const song = await studio.request<Song>("song.get");
  expect([song.title, song.tracks.map(({ notes }) => notes)]).toEqual(["Two notes", [2]]);
  await studio.ready();
  expect(await studio.page.evaluate(program)).toEqual(early);
});

const ENDS: readonly (readonly [name: string, turn: (music: Api) => Partial<Api>])[] = [
  ["dropped", (music) => ({
    request: async (call) => {
      const answer = await music.request<never>(call);
      if (call.method === "export.start") await music.request({ method: "export.cancel" });
      return answer;
    },
  })],
  ["failed", (music) => ({
    on: (name, listener) => music.on(name, (params) => listener((params as { state: string }).state === "done" ? { state: "failed" } : params)),
  })],
];

for (const [name, turn] of ENDS) {
  test(`the documented script tells that its export is ${name}`, async ({ studio }) => {
    await studio.open();
    const script = `(async (window) => { ${EXAMPLE}; return "a file"; })({ playdqmj1Music: { ...playdqmj1Music, ...(${turn.toString()})(playdqmj1Music) } })`;
    const waiting = 'new Promise((resolve) => { setTimeout(resolve, 5000, "still waiting"); })';
    expect(await studio.page.evaluate(`Promise.race([${script}.catch(String), ${waiting}])`)).toMatch(/^Error: the export/);
  });
}

test("the page is ready once its ROM and its song are open", async ({ studio }) => {
  says("A promise that settles once the page has opened the ROM and the song that the browser keeps.");
  await studio.open();
  await studio.chooseRom(syntheticRom(64));
  await studio.request("song.open_game", { id: 0 });
  await studio.rename("KEPT");
  await studio.stores("KEPT");
  await expect.poll(() => studio.files()).toHaveLength(1);
  await studio.page.addInitScript(() => {
    const read = async () => {
      const [rom, song] = await Promise.all(["rom.status", "song.get"].map((method) => window.playdqmj1Music?.request<{ loaded: boolean; title: string }>({ method })));
      return [rom?.loaded, song?.title];
    };
    window.addEventListener("playdqmj1music", () => {
      const first = read().catch(String);
      Object.assign(window, { seen: window.playdqmj1Music?.ready.then(async () => [await first, await read()]) });
    });
  });
  await studio.page.reload();
  const [first, last] = await studio.page.evaluate<[unknown, unknown]>("new Promise((resolve) => { const look = () => (window.seen ? resolve(window.seen) : setTimeout(look, 10)); look(); })");
  expect(first).not.toEqual([true, "KEPT"]);
  expect(last).toEqual([true, "KEPT"]);
});

test("a command that fails for a cause of the browser has an error without a code", async ({ studio }) => {
  says("A command can also fail for a cause outside it, such as a lack of room or of sound: that error has no code.");
  await studio.page.addInitScript(() => {
    window.AudioContext = class { constructor() { throw new DOMException("no device", "NotSupportedError"); } } as never;
  });
  await studio.open();
  const failure = await studio.page.evaluate(async () => {
    const play = () => window.playdqmj1Music?.request({ method: "transport.play" }).then(() => null, (error: unknown) => (error instanceof Error ? [error.message, "code" in error] : null));
    await play();
    return play();
  });
  expect(failure).toEqual([expect.stringContaining("no device"), false]);
});

test("neither the ROM nor the song leaves the page", async ({ studio }) => {
  says("They work in the browser of the visitor: no server answers them, and neither the ROM nor the song leaves the page.");
  const sent: string[] = [];
  await studio.open();
  studio.page.on("request", (request) => { if (!request.url().startsWith("blob:")) sent.push(`${request.method()} ${request.url()}`); });
  await studio.chooseRom(syntheticRom(64));
  await studio.request("song.open_game", { id: 0 });
  await studio.page.evaluate(program);
  await studio.stores("Two notes");
  expect(sent.filter((each) => !/^GET \S+\/assets\/\S+\.(?:js|wasm)$/.test(each))).toEqual([]);
});

test("a page that cannot start tells a script why", async ({ studio }) => {
  says("It is rejected with the cause when the page cannot start.");
  await studio.page.addInitScript(() => {
    Crypto.prototype.randomUUID = () => { throw new Error("no name for the song"); };
    window.addEventListener("playdqmj1music", () => Object.assign(window, { outcome: window.playdqmj1Music?.ready.then(() => "ready", String) }));
  });
  await studio.page.goto(studio.address);
  await expect.poll(() => studio.page.evaluate("window.outcome")).toBe("Error: no name for the song");
  await expect(studio.notice).toContainText("The page could not start: no name for the song");
  await expect(studio.page.locator("#studio")).not.toHaveAttribute("data-ready");
});

for (const path of [PATHS.api, PATHS.cli]) {
  test(`${path} is read without a script, at any width, and shows no scroll bar`, async ({ browser, studio }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    for (const width of [2_560, 1_440, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const answer = await page.goto(new URL(path, studio.address).href);
      expect(answer?.status()).toBe(200);
      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading).toBeVisible();
      const widest = await page.locator("html").evaluate((html) => [html.scrollWidth, ...[...html.querySelectorAll("pre, table, section")].filter((each) => each.scrollWidth > each.clientWidth + 1).map((each) => `${each.localName} ${each.textContent.slice(0, 60)}`)]);
      expect(widest).toEqual([width]);
      expect(await page.locator("html").evaluate((html) => getComputedStyle(html).scrollbarWidth)).toBe("none");
    }
    await context.close();
  });
}

test("the foot of each page leads to the documents, and a document leads back", async ({ studio }) => {
  for (const [home, names] of [["", ["API", "Command line"]], ["fr/", ["API", "Ligne de commande"]], ["ja/", ["API", "コマンドライン"]]] as const) {
    for (const [index, path] of [PATHS.api, PATHS.cli].entries()) {
      await studio.open(home);
      await studio.page.locator("footer").getByRole("link", { name: names[index] ?? "", exact: true }).click();
      await expect(studio.page).toHaveURL(new URL(path, studio.address).href);
      await expect(studio.page.locator("html")).toHaveAttribute("lang", "en");
    }
  }
  await studio.page.locator("footer").getByRole("link", { name: "Music workshop" }).click();
  await studio.ready();
});

test("the descriptions of the commands are served as JSON of their kind", async ({ studio }) => {
  for (const [path, type] of [[PATHS.openrpc, "application/json"], [PATHS.schema, "application/json"], [PATHS.catalog, "application/linkset+json"]] as const) {
    const answer = await studio.page.request.get(new URL(path, studio.address).href);
    expect(answer.headers()["content-type"]).toContain(type);
    expect(Object.keys((await answer.json()) as object).length).toBeGreaterThan(0);
  }
});

test("a program finds each control of the workshop by its role, its name and its state", async ({ studio }) => {
  await studio.open();
  const tree = await studio.page.locator("#studio").ariaSnapshot();
  const controls = tree.split("\n").filter((line) => /^\s*- '?(?:button|slider|spinbutton|combobox|textbox|searchbox|separator|application|toolbar|region)\b/.test(line));
  expect(controls.length).toBeGreaterThan(35);
  expect(controls.filter((line) => !/^\s*- '?\w+ "/.test(line))).toEqual([]);
  for (const line of ['button "Songs of the game" [expanded]', 'button "Draw" [pressed]', 'button "Undo"', 'button "Redo" [disabled]', 'slider "Scroll in time"', 'heading "PlayDQMJ1 Music" [level=1]']) expect(tree).toContain(line);
});
