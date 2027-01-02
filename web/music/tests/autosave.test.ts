import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import type { StoredProject } from "../src/autosave.ts";
import { ProjectLocks } from "../src/project-locks.ts";
import type { Bench } from "./bench.ts";
import { bench, ROM } from "./bench.ts";
import { change, closed, create, kept, list, ofKind, open, place, quiet, refused, rename, save, settle, visit, watched, written } from "./kept-songs.ts";
import { FakeBrowser } from "./storage.ts";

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

test("a song that a person takes in hand while the store answers is not replaced", async () => {
  const browser = new FakeBrowser();
  await closed(browser, "Mine");
  const tab = browser.tab();
  let isInHand = false;
  const made = await bench({ ...tab, isInHand: () => isInHand, store: { ...tab.store, read: async (id) => { isInHand = true; return tab.store.read(id); } } });
  await made.autosave.resume();
  assert.deepEqual([made.model.song?.title, kept(made)], ["New song", ["Mine ready"]]);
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

test("the work that no file holds comes before a later song that a file holds, and the latest comes first", async () => {
  const browser = new FakeBrowser();
  await place(browser, "saved", "Saved", { unsaved: false, changed: 9 });
  await place(browser, "older", "Older", { changed: 1 });
  await place(browser, "newer", "Newer", { changed: 2 });
  const made = await visit(browser);
  assert.deepEqual([made.model.song?.title, kept(made), browser.titles()], ["Newer", ["Older ready"], ["Newer", "Older"]]);
});

test("a tab waits for its own song, for no other, and passes one that another tab holds", async () => {
  const browser = new FakeBrowser();
  await place(browser, "own", "Own", { changed: 1 });
  await place(browser, "other", "Other", { changed: 2 });
  await browser.tab().locks.claim("own", 0);
  const { tab, done } = watched(browser.tab("own"));
  const made = await visit(browser, tab);
  assert.deepEqual(ofKind(done, "claim").slice(1), ["claim own 2000", "claim other 0", "claim other 0"]);
  assert.deepEqual([made.model.song?.title, kept(made), tab.tab.last()], ["Other", [], "other"]);
});

test("a tab at work reads no song, and one that waits for the ROM takes no other song", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await place(browser, "work", "Work");
  const { tab, done } = watched(browser.tab());
  const busy = await bench(tab);
  await rename(busy, "Busy");
  await busy.autosave.resume();
  assert.deepEqual([ofKind(done, "read"), kept(busy)], [[], ["Work ready"]]);
  const game = await bench(browser.tab());
  await game.api.loadRom(ROM.buffer);
  await game.api.request({ method: "song.open_game", params: { id: 1 } });
  browser.records.set("game", { title: "Game", file: game.session.request<{ file: string }>({ method: "song.save" }).file, unsaved: true, opening: { from: "game", lost: 0 }, changed: 99 });
  const waiting = await visit(browser);
  assert.deepEqual([waiting.model.song?.title, kept(waiting)], ["New song", ["Game no_rom", "Work ready"]]);
  await waiting.api.loadRom(ROM.buffer);
  await waiting.autosave.romOpened();
  assert.deepEqual([waiting.model.song?.title, kept(waiting)], ["SHORT_TUNE", ["Work ready"]]);
});

test("the ROM makes its songs ready in a tab at work, and leaves those of another version as they are", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const game = await bench(browser.tab());
  await game.api.loadRom(ROM.buffer);
  await game.api.request({ method: "song.open_game", params: { id: 1 } });
  const { file } = game.session.request<{ file: string }>({ method: "song.save" });
  await place(browser, "older", "Older", { changed: 9 });
  change(browser, "Older", ({ file: text, ...project }) => ({ ...project, file: text.replace('"version":2', '"version":1') }));
  browser.records.set("game", { title: "Game", file, unsaved: true, opening: { from: "game", lost: 0 }, changed: 1 });
  let isInHand = false;
  const made = await visit(browser, { ...browser.tab(), isInHand: () => isInHand });
  assert.deepEqual(kept(made), ["Older other_version", "Game no_rom"]);
  isInHand = true;
  await made.api.loadRom(ROM.buffer);
  await made.autosave.romOpened();
  assert.deepEqual([made.model.song?.title, kept(made)], ["New song", ["Older other_version", "Game ready"]]);
});

test("a song that a file holds is never cleared while it is shown, held by another tab or changed since", async () => {
  const browser = new FakeBrowser();
  await place(browser, "shown", "Shown", { unsaved: false });
  const { tab, done } = watched(browser.tab());
  assert.equal((await visit(browser, tab)).model.song?.title, "Shown");
  assert.deepEqual([browser.titles(), ofKind(done, "remove shown")], [["Shown"], []]);
  const other = new FakeBrowser();
  for (const id of ["held", "changed", "cleared"]) await place(other, id, id, { unsaved: false });
  await other.tab().locks.claim("held", 0);
  const last = other.tab();
  const read = async (id: string): Promise<unknown> => {
    const project = await last.store.read(id);
    return id === "changed" ? { ...(project as StoredProject), unsaved: true } : project;
  };
  const made = await bench({ ...last, store: { ...last.store, read } });
  await rename(made, "Busy");
  await made.autosave.resume();
  assert.deepEqual(other.titles(), ["changed", "held"]);
  const taken = await last.locks.taken();
  assert.deepEqual(["held", "changed", "cleared"].map((id) => taken.has(id)), [true, false, false]);
});

test("each change is written once, and a page that leaves writes only what is not written yet", async (context) => {
  const pause = quiet(context);
  const browser = new FakeBrowser();
  const { tab, done } = watched(browser.tab());
  const made = await bench(tab);
  for (const title of ["1", "2", "3"]) {
    await rename(made, title);
    context.mock.timers.tick(300);
  }
  context.mock.timers.tick(100);
  await settle();
  await pause();
  assert.equal(ofKind(done, "write").length, 1);
  await rename(made, "4");
  made.autosave.now();
  await settle();
  await pause();
  assert.equal(ofKind(done, "write").length, 2);
  assert.equal(made.autosave.leaving(), true);
  assert.equal(ofKind(done, "write").length, 2);
  await rename(made, "5");
  assert.equal(made.autosave.leaving(), true);
  await settle();
  assert.deepEqual([ofKind(done, "write").length, ofKind(done, "all"), browser.titles()], [3, [], ["5"]]);
});

test("a song that a file holds leaves its place to the one that replaces it", async () => {
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const made = await written(browser, "Saved", tab);
  await save(made);
  await settle();
  const own = tab.tab.last();
  await create(made, "Next");
  await rename(made, "Next, changed");
  made.autosave.now();
  await settle();
  assert.deepEqual([browser.titles(), tab.tab.last()], [["Next, changed"], own]);
  await save(made);
  await settle();
  await place(browser, "kept", "Kept");
  await open(made, "kept");
  await settle();
  assert.deepEqual([made.model.song?.title, browser.titles(), tab.tab.last()], ["Kept", ["Kept"], "kept"]);
  assert.deepEqual([...(await tab.locks.taken())], ["kept"]);
});

test("opening a song twice at once does not clear it, even when a file holds it", async () => {
  const browser = new FakeBrowser();
  await place(browser, "kept", "Kept", { unsaved: false });
  const { tab, done } = watched(browser.tab());
  const made = await bench(tab);
  await Promise.all([open(made, "kept"), open(made, "kept")]);
  await settle();
  done.length = 0;
  await open(made, "kept");
  assert.deepEqual(done, []);
  assert.deepEqual([made.model.song?.title, browser.titles()], ["Kept", ["Kept"]]);
});

test("a list shows itself for a song that it did not have, and stays closed otherwise", async () => {
  const browser = new FakeBrowser();
  await place(browser, "first", "First", { changed: 1 });
  await place(browser, "saved", "Saved", { unsaved: false });
  const made = await bench(browser.tab());
  const close = (): unknown => made.model.setView({ kept: false });
  close();
  await list(made);
  assert.deepEqual([kept(made), made.model.view.kept], [["First ready"], true]);
  close();
  await list(made);
  assert.equal(made.model.view.kept, false);
  await place(browser, "second", "Second", { changed: 2 });
  await list(made);
  assert.deepEqual([kept(made), made.model.view.kept], [["Second ready", "First ready"], true]);
});

test("the browser is not asked to keep a song that a file holds", async () => {
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  await rename(made, "Mine");
  await save(made);
  await settle();
  assert.deepEqual([browser.titles(), browser.asked], [["Mine"], 0]);
  await rename(made, "Mine, changed");
  made.autosave.now();
  assert.equal(browser.asked, 1);
});

test("a song with changes that a song of the game replaces is kept", async () => {
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  await made.api.loadRom(ROM.buffer);
  await rename(made, "Mine");
  await made.api.request({ method: "song.open_game", params: { id: 1 } });
  await settle();
  assert.deepEqual([made.model.song?.title, kept(made), browser.titles()], ["SHORT_TUNE", ["Mine ready"], ["Mine"]]);
});
