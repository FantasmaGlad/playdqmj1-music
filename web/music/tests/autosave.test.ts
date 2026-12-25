import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import type { StoredProject } from "../src/autosave.ts";
import { RequestError } from "../src/engine/contract.ts";
import { ProjectLocks } from "../src/project-locks.ts";
import { askToLast, SlowStorage } from "../src/project-store.ts";
import type { Bench } from "./bench.ts";
import { bench, ROM } from "./bench.ts";
import type { FakeTab } from "./storage.ts";
import { FakeBrowser } from "./storage.ts";

const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const rename = (made: Bench, title: string): Promise<unknown> => made.api.request({ method: "song.rename", params: { title } });
const create = (made: Bench, title: string): Promise<unknown> => made.api.request({ method: "song.new", params: { title, bank: { source: "console" } } });
const open = (made: Bench, id = ""): Promise<unknown> => made.api.request({ method: "project.open", params: { id } });
const kept = ({ model }: Bench): string[] => model.keeping.songs.map(({ title, state }) => `${title} ${state}`);
const refused = (reason: string) => (error: unknown): boolean => error instanceof RequestError && error.reason === reason;

function quiet(context: TestContext): () => Promise<void> {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  context.mock.method(console, "warn", () => undefined);
  return async () => {
    context.mock.timers.tick(1_000);
    await settle();
  };
}

async function written(browser: FakeBrowser, title: string, tab: FakeTab = browser.tab()): Promise<Bench> {
  const made = await bench(tab);
  await rename(made, title);
  made.autosave.now();
  await settle();
  return made;
}

async function visit(browser: FakeBrowser, tab: FakeTab = browser.tab()): Promise<Bench> {
  const made = await bench(tab);
  await made.autosave.resume();
  return made;
}

async function closed(browser: FakeBrowser, title: string): Promise<FakeTab> {
  const tab = browser.tab();
  await written(browser, title, tab);
  tab.close();
  return tab;
}

function change(browser: FakeBrowser, title: string, edit: (project: StoredProject) => unknown): void {
  for (const [id, value] of browser.records) if ((value as StoredProject).title === title) browser.records.set(id, edit(value as StoredProject));
}

test("the empty song that a page starts with is never written", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  await pause();
  assert.equal(made.autosave.leaving(), true);
  await settle();
  assert.equal(browser.records.size, 0);
});

test("a change is written within a second, even when others follow", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  for (const title of ["1", "2", "3"]) {
    await rename(made, title);
    context.mock.timers.tick(400);
  }
  await settle();
  assert.deepEqual(browser.titles(), ["3"]);
});

test("a page that closes before it takes its song back leaves it alone", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const tab = browser.tab();
  await bench(tab);
  await pause();
  tab.close();
  assert.deepEqual(browser.titles(), ["Mine"]);
  assert.equal((await visit(browser)).model.song?.title, "Mine");
});

test("a closed song comes back, and its changes go to the same place", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const made = await visit(browser);
  assert.deepEqual([made.model.song?.title, made.model.unsaved, made.model.opening.from], ["Mine", true, "new"]);
  await rename(made, "Mine again");
  made.autosave.leaving();
  await settle();
  assert.deepEqual(browser.titles(), ["Mine again"]);
});

test("a song worked on before the reading ends is not replaced, and the kept one is offered", async () => {
  for (const work of [(made: Bench) => create(made, "Chosen"), (made: Bench) => rename(made, "Chosen")]) {
    const browser = new FakeBrowser();
    await closed(browser, "Old");
    const made = await bench(browser.tab());
    await work(made);
    await made.autosave.resume();
    made.autosave.now();
    await settle();
    assert.equal(made.model.song?.title, "Chosen");
    assert.deepEqual(kept(made), ["Old ready"]);
    assert.deepEqual(browser.titles(), ["Chosen", "Old"]);
  }
});

test("a song changed while its store answers is not replaced", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Old");
  const made = await bench(browser.tab());
  const resumed = made.autosave.resume();
  await rename(made, "Quick");
  await resumed;
  assert.deepEqual([made.model.song?.title, kept(made)], ["Quick", ["Old ready"]]);
  const tab = browser.tab();
  await made.api.request({ method: "file.save", params: { kind: "project" } });
  const late: Bench = await bench({ ...tab, store: { ...tab.store, read: async (id) => { await rename(late, "Late"); return tab.store.read(id); } } });
  await late.autosave.resume();
  assert.deepEqual([late.model.song?.title, kept(late)], ["Late", ["Old ready"]]);
});

test("two tabs never write over each other", async () => {
  const browser = new FakeBrowser();
  const first = await written(browser, "First");
  const second = await visit(browser);
  assert.deepEqual([second.model.song?.title, kept(second)], ["New song", []]);
  await create(second, "Second");
  await rename(first, "First again");
  for (const { autosave } of [first, second]) autosave.now();
  await settle();
  assert.deepEqual(browser.titles(), ["First again", "Second"]);
});

test("a tab takes its own song first, then work that no file holds, then the last one", async () => {
  const browser = new FakeBrowser();
  const own = await closed(browser, "Own");
  await closed(browser, "Other");
  const saved = await written(browser, "Saved");
  await saved.api.request({ method: "file.save", params: { kind: "project" } });
  await settle();
  await saved.autosave.resume();
  assert.equal((await visit(browser, own)).model.song?.title, "Own");
  assert.equal((await visit(browser)).model.song?.title, "Other");
});

test("a song saved in a file is kept while it is the only one, and cleared otherwise", async () => {
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const made = await written(browser, "Saved", tab);
  await made.api.request({ method: "file.save", params: { kind: "project" } });
  await settle();
  tab.close();
  const again = browser.tab();
  const { model } = await visit(browser, again);
  assert.deepEqual([model.song?.title, model.unsaved], ["Saved", false]);
  again.close();
  await closed(browser, "Work");
  assert.equal((await visit(browser)).model.song?.title, "Work");
  assert.deepEqual(browser.titles(), ["Work"]);
});

test("a stored song that cannot be read is left whole, offered as a file, and does not hide the others", async (context) => {
  quiet(context);
  const damages: ((project: StoredProject) => unknown)[] = [
    (project) => ({ ...project, file: "later format" }),
    (project) => ({ ...project, opening: { from: "later", lost: 0 } }),
    ({ title, file }) => ({ title, song: file }),
    () => null,
    ({ file: _, ...project }) => project,
  ];
  for (const damage of damages) {
    const browser = new FakeBrowser();
    await closed(browser, "Good");
    await closed(browser, "Bad");
    change(browser, "Bad", damage);
    const before = structuredClone([...browser.records]);
    const made = await visit(browser);
    made.autosave.leaving();
    await settle();
    assert.deepEqual([made.model.song?.title, made.model.keeping.songs.map(({ state }) => state)], ["Good", ["unreadable"]]);
    const [id = ""] = made.model.keeping.songs.map((song) => song.id);
    assert.deepEqual(browser.records.get(id), before.find(([each]) => each === id)?.[1]);
    await assert.rejects(open(made, id), refused("invalid_file"));
    await made.api.request({ method: "project.save", params: { id } });
    assert.ok((await made.downloads[0]?.blob.text())?.length);
    assert.equal(made.model.song?.title, "Good");
  }
});

test("a kept song of another version says so, stays whole and is saved as a file", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await closed(browser, "Older");
  change(browser, "Older", ({ file, ...project }) => ({ ...project, file: file.replace('"version":2', '"version":1') }));
  const made = await visit(browser);
  assert.deepEqual(kept(made), ["Older other_version"]);
  const [id = ""] = made.model.keeping.songs.map((song) => song.id);
  await assert.rejects(open(made, id), refused("other_version"));
  assert.deepEqual(kept(made), ["Older other_version"]);
  await made.api.request({ method: "project.save", params: { id } });
  assert.match((await made.downloads[0]?.blob.text()) ?? "", /"version":1/);
});

test("a reading that fails holds no song back, here or in another tab", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const tab = browser.tab();
  let left = 1;
  const read = async (id: string): Promise<unknown> => {
    if (left > 0) throw new Error(`refused ${left--}`);
    return tab.store.read(id);
  };
  const made = await bench({ ...tab, store: { ...tab.store, read } });
  await made.autosave.resume();
  assert.deepEqual([made.model.keeping.failure, kept(made)], ["refused 1", ["Mine ready"]]);
  const other = await visit(browser);
  assert.equal(other.model.song?.title, "Mine");
  for (const method of ["project.open", "project.delete"]) {
    const third = new FakeBrowser();
    await closed(third, "Mine");
    const holder = third.tab();
    const fail = async (): Promise<never> => { throw new Error("refused"); };
    const failing = await bench({ ...holder, store: { ...holder.store, ...(method === "project.open" ? { read: fail } : { remove: fail }) } });
    await rename(failing, "Next");
    await failing.autosave.resume();
    await assert.rejects(failing.api.request({ method, params: { id: failing.model.keeping.songs[0]?.id } }), /refused/);
    assert.equal((await visit(third)).model.song?.title, "Mine");
  }
});

test("a list that could not be read is read again once the storage works", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const made = await bench(browser.tab());
  browser.refusal = new Error("refused");
  await made.autosave.resume();
  assert.deepEqual([made.model.keeping.failure, kept(made)], ["refused", []]);
  browser.refusal = null;
  await rename(made, "Next");
  await pause();
  assert.deepEqual([made.model.keeping.failure, kept(made)], [null, ["Mine ready"]]);
});

test("a program that changes the list it was given changes nothing in the page", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const made = await bench(browser.tab());
  await rename(made, "Next");
  const songs = await made.api.request<{ id: string; title: string }[]>({ method: "project.list" });
  Object.assign(songs[0] ?? {}, { id: "other", title: "evil" });
  songs.length = 0;
  assert.deepEqual(kept(made), ["Mine ready"]);
  assert.ok(browser.records.has(made.model.keeping.songs[0]?.id ?? ""));
});

test("a song that needs the ROM waits for it", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const game = await bench(tab);
  await game.api.loadRom(ROM.buffer);
  await game.api.request({ method: "song.open_game", params: { id: 1 } });
  game.autosave.leaving();
  await settle();
  tab.close();
  for (const [title, takes] of [["SHORT_TUNE", false], ["New song", true], ["Meanwhile", false]] as const) {
    const other = browser.tab();
    let isInHand = false;
    const made = await visit(browser, { ...other, isInHand: () => isInHand });
    assert.deepEqual(kept(made), ["SHORT_TUNE no_rom"]);
    if (title === "Meanwhile") await rename(made, title);
    isInHand = takes;
    await made.api.loadRom(ROM.buffer);
    await made.autosave.romOpened();
    assert.equal(made.model.song?.title, title);
    other.close();
  }
});

test("a song with changes that a program replaces is kept, the one that a person gives up is not", async () => {
  const browser = new FakeBrowser();
  const made = await written(browser, "Mine");
  await rename(made, "Mine, changed");
  await create(made, "Next");
  await settle();
  assert.deepEqual([kept(made), browser.titles()], [["Mine, changed ready"], ["Mine, changed"]]);
  await rename(made, "Given up");
  made.model.replacement = [{ method: "song.new", params: { title: "Last", bank: { source: "console" } } }];
  await ACTIONS.replace.run(made.context);
  made.autosave.now();
  await settle();
  assert.deepEqual(browser.titles(), ["Last", "Mine, changed"]);
});

test("a refused opening does not give up the song", async () => {
  const browser = new FakeBrowser();
  const made = await written(browser, "Mine");
  await assert.rejects(made.api.request({ method: "song.open", params: { file: "bad" } }), refused("invalid_file"));
  made.model.replacement = [{ method: "song.open", params: { file: "bad" } }];
  await assert.rejects(ACTIONS.replace.run(made.context), refused("invalid_file"));
  await create(made, "Next");
  await settle();
  assert.deepEqual(browser.titles(), ["Mine"]);
});

test("opening a kept song exchanges it with the one shown", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "A");
  const made = await bench(browser.tab());
  await rename(made, "B");
  await made.autosave.resume();
  await ACTIONS.open_kept.run(made.context);
  await settle();
  assert.deepEqual([made.model.song?.title, made.model.unsaved, kept(made)], ["A", true, ["B ready"]]);
  await ACTIONS.open_kept.run(made.context);
  await settle();
  assert.deepEqual([made.model.song?.title, kept(made), browser.titles()], ["B", ["A ready"], ["A", "B"]]);
});

test("a kept song opens in one tab only, and opening it twice at once loses nothing", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Kept");
  const [first, second] = [await bench(browser.tab()), await bench(browser.tab())];
  for (const [index, made] of [first, second].entries()) {
    await rename(made, `Tab ${index}`);
    await made.autosave.resume();
    assert.deepEqual(kept(made), ["Kept ready"]);
  }
  const id = first.model.keeping.songs[0]?.id ?? "";
  await Promise.all([open(first, id), open(first, id)]);
  await settle();
  for (const method of ["project.open", "project.delete"]) await assert.rejects(second.api.request({ method, params: { id } }), refused("in_use"));
  await assert.rejects(first.api.request({ method: "project.delete", params: { id } }), refused("in_use"));
  assert.deepEqual([first.model.song?.title, second.model.song?.title, kept(second)], ["Kept", "Tab 1", ["Tab 0 ready"]]);
  assert.deepEqual(browser.titles().filter((title) => title !== "Tab 1"), ["Kept", "Tab 0"]);
});

test("a kept song goes away for good when a person says so, and no other does", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "A");
  await closed(browser, "B");
  const made = await bench(browser.tab());
  await rename(made, "Mine");
  await made.autosave.resume();
  assert.deepEqual(kept(made), ["B ready", "A ready"]);
  await ACTIONS.delete_kept.run(made.context);
  assert.equal(made.model.view.dialog, "delete");
  assert.equal(browser.records.size, 2);
  made.model.setKeeping({ songs: made.model.keeping.songs.toReversed() });
  await ACTIONS.confirm_delete.run(made.context);
  assert.deepEqual([kept(made), browser.titles()], [["A ready"], ["A"]]);
  await assert.rejects(open(made, "absent"), refused("unknown_song"));
  await assert.rejects(open(made, 1 as never), refused("out_of_range"));
});

test("the browser is asked once to keep the songs, at the first change and never at an opening", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  await create(made, "Opened");
  await pause();
  assert.equal(browser.asked, 0);
  for (const title of ["1", "2"]) {
    await rename(made, title);
    await pause();
    assert.equal(browser.asked, 1);
  }
  await create(made, "Next");
  await rename(made, "Next, changed");
  await pause();
  assert.equal(browser.asked, 1);
  const again = new FakeBrowser();
  await closed(again, "Mine");
  again.asked = 0;
  const back = await visit(again);
  await pause();
  assert.deepEqual([back.model.unsaved, again.asked], [true, 0]);
  await rename(back, "Mine, changed");
  await pause();
  assert.equal(again.asked, 1);
});

test("a storage that lasts, that is refused, that fails or that is absent stops nothing", async (context) => {
  const logged = [context.mock.method(console, "info", () => undefined), context.mock.method(console, "warn", () => undefined)];
  const asked: string[] = [];
  const storage = (persisted: boolean, persist: () => Promise<boolean>) => ({ persisted: async () => persisted, persist: async () => { asked.push("persist"); return persist(); } });
  const cases = [
    [storage(false, async () => true), 1, [0, 0]],
    [storage(true, () => assert.fail("asked again")), 0, [0, 0]],
    [storage(false, async () => false), 1, [1, 0]],
    [storage(false, async () => { throw new Error("refused"); }), 1, [0, 1]],
    [{}, 0, [1, 0]],
    [undefined, 0, [1, 0]],
  ] as const;
  for (const [given, times, lines] of cases) {
    asked.length = 0;
    for (const { mock } of logged) mock.resetCalls();
    await askToLast(given);
    assert.deepEqual([asked.length, logged.map(({ mock }) => mock.callCount())], [times, lines]);
  }
});

test("a refused storage warns, asks before leaving, tries again, and stops warning once it works", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  const made = await written(browser, "Before");
  assert.deepEqual([made.model.keeping.failure, made.autosave.leaving()], [null, true]);
  browser.refusal = new Error("the disk is full");
  await rename(made, "Lost?");
  await pause();
  assert.equal(made.model.keeping.failure, "the disk is full");
  assert.equal(made.model.view.kept, true);
  assert.equal(made.autosave.leaving(), false);
  await made.api.request({ method: "view.set", params: { kept: false } });
  await create(made, "Next");
  await settle();
  assert.equal(made.model.view.kept, false);
  browser.refusal = null;
  await rename(made, "Next, changed");
  await pause();
  assert.deepEqual([made.model.keeping.failure, made.autosave.leaving()], [null, true]);
  assert.deepEqual(browser.titles(), ["Lost?", "Next, changed"]);
});

test("a storage that answers late stops the warning once it has written", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  const { promise, resolve } = Promise.withResolvers<void>();
  browser.refusal = new SlowStorage(promise);
  await rename(made, "Mine");
  await pause();
  assert.equal(made.model.keeping.failure, "the browser storage does not answer");
  browser.refusal = null;
  resolve();
  await settle();
  assert.deepEqual([made.model.keeping.failure, browser.titles()], [null, ["Mine"]]);
});

test("a list asked while songs are written has each of them that no tab holds", async () => {
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const { locks, store } = tab;
  let isWriting = true;
  const made = await bench({
    ...tab,
    store: { ...store, all: async () => { const all = await store.all(); isWriting = false; return all; } },
    locks: { ...locks, taken: () => {
      const writing = isWriting ? ["other"] : [];
      return locks.taken().then((held) => new Set([...held, ...writing]));
    } },
  });
  browser.records.set("other", { title: "Other", file: "{}", unsaved: true, opening: { from: "new", lost: 0 }, changed: 1 });
  await made.api.request({ method: "project.list" });
  assert.deepEqual(kept(made), ["Other ready"]);
});

test("a song saved in a file may be left without a question", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  browser.refusal = new Error("refused");
  const made = await visit(browser);
  assert.equal(made.model.keeping.failure, "refused");
  assert.equal(made.autosave.leaving(), true);
  await rename(made, "Mine");
  await pause();
  assert.equal(made.autosave.leaving(), false);
  await made.api.request({ method: "file.save", params: { kind: "project" } });
  assert.equal(made.autosave.leaving(), true);
});

test("a storage that answers late gives the song back, or offers it, and its warning goes away", async (context) => {
  quiet(context);
  for (const busy of [false, true]) {
    const browser = new FakeBrowser();
    await closed(browser, "Mine");
    const made = await bench(browser.tab());
    const { promise, resolve } = Promise.withResolvers<void>();
    browser.refusal = new SlowStorage(promise);
    await made.autosave.resume();
    assert.deepEqual([made.model.keeping.failure, kept(made)], ["the browser storage does not answer", []]);
    if (busy) await rename(made, "Meanwhile");
    browser.refusal = null;
    resolve();
    await settle();
    assert.deepEqual([made.model.keeping.failure, made.model.song?.title, kept(made)], busy ? [null, "Meanwhile", ["Mine ready"]] : [null, "Mine", []]);
  }
});

test("a song that a person takes in hand while the store answers is not replaced", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const tab = browser.tab();
  let isInHand = false;
  const made = await bench({ ...tab, isInHand: () => isInHand, store: { ...tab.store, read: async (id) => { isInHand = true; return tab.store.read(id); } } });
  await made.autosave.resume();
  assert.deepEqual([made.model.song?.title, kept(made)], ["New song", ["Mine ready"]]);
});

test("a list that comes late after a song is replaced takes its warning away", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const { promise, resolve } = Promise.withResolvers<void>();
  let isSlow = false;
  const made = await bench({ ...tab, store: { ...tab.store, all: async () => { if (isSlow) throw new SlowStorage(promise); return tab.store.all(); } } });
  await rename(made, "Mine");
  isSlow = true;
  await create(made, "Next");
  await settle();
  assert.equal(made.model.keeping.failure, "the browser storage does not answer");
  isSlow = false;
  resolve();
  await settle();
  assert.deepEqual([made.model.keeping.failure, kept(made)], [null, ["Mine ready"]]);
});

test("a storage that ends by refusing keeps its warning", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const made = await bench(browser.tab());
  const { promise, reject } = Promise.withResolvers<void>();
  browser.refusal = new SlowStorage(promise);
  await made.autosave.resume();
  browser.refusal = new Error("refused");
  reject(new Error("refused"));
  await settle();
  assert.deepEqual([made.model.keeping.failure, made.model.song?.title], ["refused", "New song"]);
});

test("each song that another one replaces is listed, even when its lock is granted late", async (context) => {
  const { locks: shared } = navigator;
  const ask = shared.request.bind(shared) as (...given: unknown[]) => Promise<unknown>;
  context.mock.method(shared, "request", async (...given: unknown[]) => {
    await settle();
    return ask(...given);
  });
  const made = await bench({ ...new FakeBrowser().tab(), locks: new ProjectLocks() });
  const titles = Array.from({ length: 12 }, (_, index) => `Replaced ${index}`);
  for (const title of titles) {
    await create(made, title);
    await rename(made, title);
  }
  await create(made, "Shown");
  for (let turn = 0; turn < 10; turn += 1) await settle();
  await made.api.request({ method: "project.list" });
  assert.deepEqual(made.model.keeping.songs.map(({ title }) => title).sort(), titles.toSorted());
});
