import type { StoredProject } from "./autosave.ts";

const DATABASE = "playdqmj1-music";
const STORE = "projects";
const ANSWER_WITHIN_MS = 5_000;

export type StoredEntry = { readonly id: string; readonly value: unknown };

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("the browser storage failed")));
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error ?? new Error("the browser storage gave up a change")));
  });
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error("the browser storage does not answer")), ANSWER_WITHIN_MS);
  try {
    return await Promise.race([work, promise]);
  } finally {
    clearTimeout(timer);
  }
}

export class ProjectStore {
  private readonly factory: () => IDBFactory;
  private database: Promise<IDBDatabase> | null = null;

  constructor(factory: () => IDBFactory) {
    this.factory = factory;
  }

  async all(): Promise<readonly StoredEntry[]> {
    const [ids, values] = await this.ask("readonly", (store) => [store.getAllKeys(), store.getAll()] as const);
    return ids.result.map((id, index) => ({ id: String(id), value: values.result[index] as unknown }));
  }

  async read(id: string): Promise<unknown> {
    return (await this.ask("readonly", (store) => store.get(id))).result;
  }

  async write(id: string, project: StoredProject): Promise<void> {
    await this.ask("readwrite", (store) => store.put(project, id));
  }

  async remove(id: string): Promise<void> {
    await this.ask("readwrite", (store) => store.delete(id));
  }

  private ask<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => T): Promise<T> {
    return inTime(this.answer(mode, make));
  }

  private async answer<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => T): Promise<T> {
    this.database ??= this.open();
    const transaction = (await this.database).transaction(STORE, mode);
    const done = completed(transaction);
    const asked = make(transaction.objectStore(STORE));
    transaction.commit();
    await done;
    return asked;
  }

  private async open(): Promise<IDBDatabase> {
    try {
      const request = this.factory().open(DATABASE, 1);
      request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE));
      const database = await settled(request);
      database.addEventListener("close", () => { this.database = null; });
      database.addEventListener("versionchange", () => {
        database.close();
        this.database = null;
      });
      return database;
    } catch (error) {
      this.database = null;
      throw error;
    }
  }
}
