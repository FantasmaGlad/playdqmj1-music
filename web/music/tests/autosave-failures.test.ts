import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS } from "../src/actions.ts";
import type { StoredProject } from "../src/autosave.ts";
import type { Call } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import { askToLast, SlowStorage } from "../src/project-store.ts";
import type { Bench } from "./bench.ts";
import { bench } from "./bench.ts";
import { change, closed, create, kept, list, ofKind, open, place, quiet, refused, rename, save, settle, visit, watched, written } from "./kept-songs.ts";
import type { FakeTab } from "./storage.ts";
import { FakeBrowser } from "./storage.ts";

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

test("a record is a song when each of its fields has its kind, and unreadable when one does not", async (context) => {
  quiet(context);
  const cases: readonly (readonly [Readonly<Record<string, unknown>>, string])[] = [
    [{ opening: { from: "new", lost: 0 } }, "Mine ready"],
    [{ opening: { from: "game", lost: 3 } }, "Mine ready"],
    [{ opening: { from: "file", lost: 0 } }, "Mine ready"],
    [{ title: 1 }, " unreadable"],
    [{ unsaved: "yes" }, " unreadable"],
    [{ changed: Number.NaN }, " unreadable"],
    [{ changed: "1" }, " unreadable"],
    [{ opening: { from: "new", lost: 0.5 } }, " unreadable"],
    [{ opening: { from: "later", lost: 0 } }, " unreadable"],
    [{ opening: null }, " unreadable"],
  ];
  for (const [given, expected] of cases) {
    const browser = new FakeBrowser();
    await place(browser, "kept", "Mine", given);
    const before = structuredClone(browser.records.get("kept"));
    const made = await bench(browser.tab());
    await list(made);
    assert.deepEqual(kept(made), [expected]);
    if (expected.endsWith("ready")) await open(made, "kept");
    else await assert.rejects(open(made, "kept"), refused("invalid_file"));
    await settle();
    assert.deepEqual([made.model.song?.title, browser.records.get("kept")], [expected.endsWith("ready") ? "Mine" : "New song", before]);
  }
});

test("a record that is no song is saved as it is", async () => {
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  for (const [value, name] of [[{ title: "Odd", song: [1] }, "Odd"], [{ title: 1, file: 2 }, ""], [null, ""], ["text", ""]] as const) {
    browser.records.set("odd", value);
    made.downloads.length = 0;
    await made.api.request({ method: "project.save", params: { id: "odd" } });
    assert.equal(await made.downloads[0]?.blob.text(), JSON.stringify(value));
    assert.equal(made.downloads[0]?.name, `${made.session.fileName(name)}.dqmj1-song.json`);
  }
  await assert.rejects(made.api.request({ method: "project.save", params: { id: "absent" } }), refused("unknown_song"));
});

test("a song is written once its lock is granted, in its last state, and never without it", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const { tab, done } = watched(browser.tab());
  const made = await bench({ ...tab, locks: { ...tab.locks, claim: () => promise } });
  for (const title of ["1", "2"]) {
    await rename(made, title);
    made.autosave.now();
  }
  await settle();
  assert.deepEqual(ofKind(done, "write"), []);
  resolve(true);
  await settle();
  assert.deepEqual([ofKind(done, "write").length, browser.titles()], [1, ["2"]]);
  for (const [claim, failure] of [[async () => false, null], [async (): Promise<never> => { throw new Error("no locks"); }, "no locks"]] as const) {
    const other = new FakeBrowser();
    const alone = await bench({ ...other.tab(), locks: { ...other.tab().locks, claim } });
    await rename(alone, "Mine");
    alone.autosave.now();
    await settle();
    assert.deepEqual([other.records.size, alone.model.keeping.failure, alone.autosave.leaving()], [0, failure, failure === null]);
  }
});

test("a change made while the one before is written is not taken for written", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const tab = browser.tab();
  const { promise, resolve } = Promise.withResolvers<void>();
  const writes: string[] = [];
  const write = async (id: string, project: StoredProject): Promise<void> => {
    writes.push(project.title);
    if (writes.length > 1) throw new Error("refused");
    await promise;
    await tab.store.write(id, project);
  };
  const made = await bench({ ...tab, store: { ...tab.store, write } });
  for (const title of ["1", "2"]) {
    await rename(made, title);
    made.autosave.now();
    await settle();
  }
  resolve();
  await settle();
  assert.deepEqual([writes, browser.titles(), made.model.keeping.failure, made.autosave.leaving()], [["1", "2"], ["1"], "refused", false]);
});

test("a song that could not be written is listed once, saved, opened and deleted from the page itself", async (context) => {
  quiet(context);
  const unwritten = async (): Promise<{ browser: FakeBrowser; made: Bench; id: string; allow: () => void }> => {
    const browser = new FakeBrowser();
    const tab = browser.tab();
    let isRefusing = false;
    const write = async (id: string, project: StoredProject): Promise<void> => {
      if (isRefusing) throw new Error("refused");
      await tab.store.write(id, project);
    };
    const made = await written(browser, "Written", { ...tab, store: { ...tab.store, write } });
    isRefusing = true;
    await rename(made, "Unwritten");
    made.autosave.now();
    await settle();
    await list(made);
    assert.deepEqual(kept(made), []);
    await create(made, "Next");
    await settle();
    assert.deepEqual([kept(made), browser.titles()], [["Unwritten ready"], ["Written"]]);
    return { browser, made, id: made.model.keeping.songs[0]?.id ?? "", allow: () => { isRefusing = false; } };
  };
  const saved = await unwritten();
  await saved.made.api.request({ method: "project.save", params: { id: saved.id } });
  assert.match((await saved.made.downloads[0]?.blob.text()) ?? "", /"title":"Unwritten"/);
  await open(saved.made, saved.id);
  assert.equal(saved.made.model.song?.title, "Unwritten");
  const deleted = await unwritten();
  await deleted.made.api.request({ method: "project.delete", params: { id: deleted.id } });
  deleted.allow();
  await rename(deleted.made, "Next, changed");
  deleted.made.autosave.now();
  await settle();
  assert.deepEqual([kept(deleted.made), deleted.browser.titles()], [[], ["Next, changed"]]);
});

test("a song that is not written keeps its lock when it cannot be opened", async (context) => {
  quiet(context);
  const tab = new FakeBrowser().tab();
  const made = await bench({ ...tab, store: { ...tab.store, write: async () => { throw new Error("refused"); } } });
  await rename(made, "Mine");
  await create(made, "Next");
  await settle();
  const { id = "" } = made.model.keeping.songs[0] ?? {};
  const request = made.session.request.bind(made.session);
  context.mock.method(made.session, "request", (call: Call) => {
    if (call.method === "song.open") throw new RequestError(-32000, "another version", "other_version");
    return request(call);
  });
  await assert.rejects(open(made, id), refused("other_version"));
  assert.equal((await tab.locks.taken()).has(id), true);
  assert.deepEqual([made.model.song?.title, kept(made)], ["Next", ["Mine other_version"]]);
});

test("a song that a file holds and that could not be written is not written after it is replaced", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await place(browser, "kept", "Kept");
  const tab = browser.tab();
  let isRefusing = true;
  const write = async (id: string, project: StoredProject): Promise<void> => {
    if (isRefusing) throw new Error("refused");
    await tab.store.write(id, project);
  };
  const made = await bench({ ...tab, store: { ...tab.store, write } });
  await rename(made, "Saved");
  await save(made);
  await settle();
  await open(made, "kept");
  await settle();
  isRefusing = false;
  await rename(made, "Kept, changed");
  made.autosave.now();
  await settle();
  assert.deepEqual([browser.titles(), kept(made)], [["Kept, changed"], []]);
});

test("a place that cannot be cleared warns, and a storage that is only late stops warning", async (context) => {
  quiet(context);
  const cases = [
    [() => new Error("refused"), "refused", "refused"],
    [(work: Promise<void>) => new SlowStorage(work), "the browser storage does not answer", null],
  ] as const;
  for (const [refusal, before, after] of cases) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const browser = new FakeBrowser();
    await place(browser, "kept", "Kept");
    const tab = browser.tab();
    const made = await bench({ ...tab, store: { ...tab.store, remove: async () => { throw refusal(promise); } } });
    await open(made, "kept");
    await settle();
    assert.deepEqual([made.model.song?.title, made.model.keeping.failure], ["Kept", before]);
    resolve();
    await settle();
    assert.equal(made.model.keeping.failure, after);
  }
});

test("a song found damaged at its opening is listed so, until it opens", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  await place(browser, "kept", "Kept");
  const whole = browser.records.get("kept") as StoredProject;
  browser.records.set("kept", { ...whole, file: "damaged" });
  const made = await bench(browser.tab());
  await rename(made, "Mine");
  await list(made);
  assert.deepEqual(kept(made), ["Kept ready"]);
  await assert.rejects(open(made, "kept"), refused("invalid_file"));
  assert.deepEqual([made.model.song?.title, kept(made)], ["Mine", ["Kept unreadable"]]);
  browser.records.set("kept", whole);
  await open(made, "kept");
  await create(made, "Next");
  await settle();
  assert.deepEqual(kept(made).sort(), ["Kept ready", "Mine ready"]);
});

test("a failure is logged each time and shows itself the first time only", async (context) => {
  quiet(context);
  const browser = new FakeBrowser();
  const made = await bench(browser.tab());
  browser.refusal = new Error("refused");
  for (const [title, isShown] of [["1", true], ["2", false]] as const) {
    made.model.setView({ kept: false });
    await rename(made, title);
    made.autosave.now();
    await settle();
    assert.equal(made.model.view.kept, isShown);
  }
  const logged = context.mock.method(console, "warn", () => undefined);
  await rename(made, "3");
  made.autosave.now();
  await settle();
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["refused"]]);
});

test("songs read late are judged, listed again once, and their warning goes away", async (context) => {
  quiet(context);
  for (const busy of [false, true]) {
    const browser = new FakeBrowser();
    await place(browser, "kept", "Kept", { file: "damaged" });
    const { tab, done } = watched(browser.tab());
    const { promise, resolve } = Promise.withResolvers<void>();
    let isSlow = true;
    const all: FakeTab["store"]["all"] = async () => {
      if (!isSlow) return tab.store.all();
      isSlow = false;
      throw new SlowStorage(promise);
    };
    const made = await bench({ ...tab, store: { ...tab.store, all } });
    await made.autosave.resume();
    assert.deepEqual([made.model.keeping.failure, kept(made)], ["the browser storage does not answer", ["Kept ready"]]);
    if (busy) await rename(made, "Meanwhile");
    resolve();
    await settle();
    assert.deepEqual([made.model.keeping.failure, kept(made)], [null, [busy ? "Kept ready" : "Kept unreadable"]]);
    const asked = ofKind(done, "all").length;
    await rename(made, "Later");
    made.autosave.now();
    await settle();
    assert.deepEqual([ofKind(done, "all").length, browser.titles()], [asked, ["Kept", "Later"]]);
  }
});

test("a song that a page cannot take back is logged and is no failure of the storage", async (context) => {
  const logged = context.mock.method(console, "warn", () => undefined);
  const browser = new FakeBrowser();
  await place(browser, "kept", "Kept", { file: "damaged" });
  const made = await visit(browser);
  assert.deepEqual([logged.mock.callCount(), made.model.keeping.failure, kept(made)], [1, null, ["Kept unreadable"]]);
});
