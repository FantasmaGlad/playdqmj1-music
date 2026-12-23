import type { Opening } from "./view/model.ts";

const DATABASE = "playdqmj1-music";
const STORE = "projects";
export type Slot = "current" | "waiting";

export type StoredProject = { readonly file: string; readonly unsaved: boolean; readonly opening: Opening };

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("the browser storage failed")));
  });
}

function isStored(value: unknown): value is StoredProject {
  if (typeof value !== "object" || value === null) return false;
  const { file, unsaved, opening } = value as Partial<StoredProject>;
  return typeof file === "string" && typeof unsaved === "boolean" && Number.isSafeInteger(opening?.lost);
}

export class ProjectStore {
  private readonly factory: IDBFactory;
  private database: Promise<IDBDatabase> | null = null;

  constructor(factory: IDBFactory) {
    this.factory = factory;
  }

  async read(slot: Slot): Promise<StoredProject | null> {
    const value = await settled<unknown>((await this.store("readonly")).get(slot));
    return isStored(value) ? value : null;
  }

  async write(slot: Slot, project: StoredProject): Promise<void> {
    await settled((await this.store("readwrite")).put(project, slot));
  }

  async remove(slot: Slot): Promise<void> {
    await settled((await this.store("readwrite")).delete(slot));
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.database ??= this.open();
    return (await this.database).transaction(STORE, mode).objectStore(STORE);
  }

  private open(): Promise<IDBDatabase> {
    const request = this.factory.open(DATABASE, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE));
    return settled(request);
  }
}
