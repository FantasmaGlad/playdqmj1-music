import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test as base } from "@playwright/test";
import type { Song, Transport } from "../../src/engine/contract.ts";
import type { Site } from "./site.ts";
import { startSite } from "./site.ts";

export { expect };

const ROM_LOCK = "playdqmj1-music.rom";
const WRITTEN_WITHIN_MS = 5_000;

export type Stored = { id: string; title: string; unsaved: boolean };

export class StudioPage {
  readonly page: Page;
  readonly notice: Locator;
  readonly kept: Locator;
  private readonly url: string;

  constructor(page: Page, site: Site) {
    this.page = page;
    this.url = site.url;
    this.notice = page.locator("#notice");
    this.kept = page.locator("#kept");
  }

  async open(path = ""): Promise<void> {
    await this.page.goto(this.url + path);
    await this.ready();
  }

  drawn(): Promise<void> {
    return this.page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }));
  }

  focused(): Promise<string> {
    return this.page.evaluate(() => document.activeElement?.id ?? "");
  }

  async start(): Promise<void> {
    await this.page.goto(this.url);
    await this.page.waitForFunction(() => window.playdqmj1Music !== undefined);
  }

  async ready(): Promise<void> {
    await expect(this.page.locator("#studio")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
  }

  async quit(): Promise<void> {
    await this.page.goto(`${this.url}robots.txt`);
  }

  request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.page.evaluate(([name, given]) => {
      if (!window.playdqmj1Music) throw new Error("the page has no commands");
      return window.playdqmj1Music.request<never>({ method: name, params: given });
    }, [method, params] as const);
  }

  rename(title: string): Promise<Song> {
    return this.request("song.rename", { title });
  }

  async title(): Promise<string> {
    return (await this.request<Song>("song.get")).title;
  }

  async state(): Promise<string> {
    return (await this.request<Transport>("transport.status")).state;
  }

  async chooseRom(rom: Buffer): Promise<void> {
    await this.page.setInputFiles("#rom-input", { name: "synthetic.nds", mimeType: "application/octet-stream", buffer: rom });
    await expect(this.page.locator("#rom")).toContainText("ROM EUR");
  }

  async holdRomLock(): Promise<() => Promise<void>> {
    await this.page.evaluate((name) => new Promise<void>((taken) => {
      void navigator.locks.request(name, () => {
        taken();
        return new Promise<void>((release) => { Object.assign(window, { release }); });
      });
    }), ROM_LOCK);
    return () => this.page.evaluate(() => (window as unknown as { release: () => void }).release());
  }

  stored(): Promise<Stored[]> {
    return this.page.evaluate(() => new Promise<Stored[]>((resolve, reject) => {
      const opening = indexedDB.open("playdqmj1-music");
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const database = opening.result;
        if (!database.objectStoreNames.contains("projects")) {
          database.close();
          resolve([]);
          return;
        }
        const store = database.transaction("projects").objectStore("projects");
        const [ids, values] = [store.getAllKeys(), store.getAll()];
        store.transaction.oncomplete = () => {
          database.close();
          resolve(values.result.map(({ file, unsaved }: { file: string; unsaved: boolean }, index) => ({
            id: String(ids.result[index]), title: (JSON.parse(file) as { title: string }).title, unsaved,
          })));
        };
      };
    }));
  }

  async stores(...titles: string[]): Promise<void> {
    await expect.poll(async () => (await this.stored()).map(({ title }) => title).sort(), { timeout: WRITTEN_WITHIN_MS }).toEqual(titles.sort());
  }

  async damage(): Promise<void> {
    await this.page.evaluate(() => new Promise<void>((resolve) => {
      const opening = indexedDB.open("playdqmj1-music");
      opening.onsuccess = () => {
        const store = opening.result.transaction("projects", "readwrite").objectStore("projects");
        store.openCursor().onsuccess = ({ target }) => {
          const { result } = target as IDBRequest<IDBCursorWithValue | null>;
          if (!result) return;
          const value = result.value as { file: string };
          result.update({ ...value, file: value.file.replace('"version":1', '"version":9') });
          result.continue();
        };
        store.transaction.oncomplete = () => {
          opening.result.close();
          resolve();
        };
      };
    }));
  }

  write(name: string, bytes: Buffer): Promise<void> {
    return this.page.evaluate(async ([target, base64]) => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle(target, { create: true })).createWritable();
      await file.write(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
      await file.close();
    }, [name, bytes.toString("base64")] as const);
  }

  files(): Promise<string[]> {
    return this.page.evaluate(async () => {
      const names: string[] = [];
      for await (const [name] of (await navigator.storage.getDirectory()).entries()) names.push(name);
      return names.sort();
    });
  }
}

type Fixtures = { studio: StudioPage; tab: () => Promise<StudioPage>; remove: (pattern: RegExp) => void; context: BrowserContext };

export const test = base.extend<Fixtures, { site: Site }>({
  site: [async ({}, use) => {
    const site = await startSite();
    await use(site);
    await site.close();
  }, { scope: "worker" }],
  tab: async ({ context, site }, use) => {
    await use(async () => new StudioPage(await context.newPage(), site));
  },
  remove: async ({ site }, use) => {
    await use((pattern) => void site.gone.add(pattern));
    site.gone.clear();
  },
  studio: async ({ tab }, use) => {
    await use(await tab());
  },
});
