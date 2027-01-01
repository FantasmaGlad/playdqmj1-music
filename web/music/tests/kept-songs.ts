import type { TestContext } from "node:test";
import type { StoredProject } from "../src/autosave.ts";
import { RequestError } from "../src/engine/contract.ts";
import type { Bench } from "./bench.ts";
import { bench } from "./bench.ts";
import type { FakeTab } from "./storage.ts";
import { FakeBrowser } from "./storage.ts";

export const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
export const rename = (made: Bench, title: string): Promise<unknown> => made.api.request({ method: "song.rename", params: { title } });
export const create = (made: Bench, title: string): Promise<unknown> => made.api.request({ method: "song.new", params: { title, bank: { source: "console" } } });
export const open = (made: Bench, id = ""): Promise<unknown> => made.api.request({ method: "project.open", params: { id } });
export const kept = ({ model }: Bench): string[] => model.keeping.songs.map(({ title, state }) => `${title} ${state}`);
export const refused = (reason: string) => (error: unknown): boolean => error instanceof RequestError && error.reason === reason;

export function quiet(context: TestContext): () => Promise<void> {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  context.mock.method(console, "warn", () => undefined);
  return async () => {
    context.mock.timers.tick(1_000);
    await settle();
  };
}

export async function written(browser: FakeBrowser, title: string, tab: FakeTab = browser.tab()): Promise<Bench> {
  const made = await bench(tab);
  await rename(made, title);
  made.autosave.now();
  await settle();
  return made;
}

export async function visit(browser: FakeBrowser, tab: FakeTab = browser.tab()): Promise<Bench> {
  const made = await bench(tab);
  await made.autosave.resume();
  return made;
}

export async function closed(browser: FakeBrowser, title: string): Promise<FakeTab> {
  const tab = browser.tab();
  await written(browser, title, tab);
  tab.close();
  return tab;
}

export function change(browser: FakeBrowser, title: string, edit: (project: StoredProject) => unknown): void {
  for (const [id, value] of browser.records) if ((value as StoredProject).title === title) browser.records.set(id, edit(value as StoredProject));
}

export async function place(browser: FakeBrowser, id: string, title: string, given: Readonly<Record<string, unknown>> = {}): Promise<void> {
  const source = new FakeBrowser();
  await closed(source, title);
  const [project] = source.records.values();
  browser.records.set(id, { ...(project as StoredProject), ...given });
}

export const list = (made: Bench): Promise<unknown> => made.api.request({ method: "project.list" });
export const save = (made: Bench): Promise<unknown> => made.api.request({ method: "file.save", params: { kind: "project" } });

export function watched(tab: FakeTab): { tab: FakeTab; done: string[] } {
  const { store, locks } = tab;
  const done: string[] = [];
  const noted = <Given extends unknown[], T>(name: string, run: (...given: Given) => Promise<T>) => (...given: Given): Promise<T> => {
    done.push([name, ...given.filter((each) => typeof each !== "object")].join(" "));
    return run(...given);
  };
  const watchedStore = { all: noted("all", store.all), read: noted("read", store.read), write: noted("write", store.write), remove: noted("remove", store.remove) };
  return { tab: { ...tab, store: watchedStore, locks: { ...locks, claim: noted("claim", locks.claim), release: noted("release", locks.release) } }, done };
}

export const ofKind = (done: readonly string[], name: string): string[] => done.filter((line) => line.startsWith(name));
