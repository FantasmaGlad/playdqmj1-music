import { describe } from "./rom/protocol.ts";
import type { StoredProject } from "./stored-project.ts";

const DATABASE = "playdqmj1-music";
const VERSION = 2;
const PROJECTS = "projects";
const FILES = "files";
const ANSWER_WITHIN_MS = 5_000;

type Stores = Readonly<Record<"projects" | "files", IDBObjectStore>>;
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

export class SlowStorage extends Error {
  readonly work: Promise<unknown>;

  constructor(work: Promise<unknown>) {
    super("the browser storage does not answer");
    this.work = work;
  }
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new SlowStorage(work)), ANSWER_WITHIN_MS);
  try {
    return await Promise.race([work, promise]);
  } finally {
    clearTimeout(timer);
  }
}

export async function askToLast(storage: Partial<Pick<StorageManager, "persist" | "persisted">> | undefined): Promise<void> {
  try {
    if (!storage?.persist || !storage.persisted) console.info("this browser offers no lasting storage");
    else if (!(await storage.persisted()) && !(await storage.persist())) console.info("this browser may erase the songs that it keeps");
  } catch (error) {
    console.warn(describe(error));
  }
}

export class ProjectStore {
  private readonly factory: () => IDBFactory;
  private database: Promise<IDBDatabase> | null = null;

  constructor(factory: () => IDBFactory) {
    this.factory = factory;
  }

  async all(): Promise<readonly StoredEntry[]> {
    const [ids, values] = await this.ask("readonly", ({ projects }) => [projects.getAllKeys(), projects.getAll()] as const);
    return ids.result.map((id, index) => ({ id: String(id), value: values.result[index] as unknown }));
  }

  async read(id: string): Promise<unknown> {
    const [project, file] = await this.ask("readonly", ({ projects, files }) => [projects.get(id), files.get(id)] as const);
    const value: unknown = project.result;
    return typeof value === "object" && value !== null ? { ...value, file: file.result as unknown } : value;
  }

  async write(id: string, { file, ...project }: StoredProject): Promise<void> {
    await this.ask("readwrite", ({ projects, files }) => [files.put(file, id), projects.put(project, id)]);
  }

  async remove(id: string): Promise<void> {
    await this.ask("readwrite", ({ projects, files }) => [projects.delete(id), files.delete(id)]);
  }

  private ask<T>(mode: IDBTransactionMode, make: (stores: Stores) => T): Promise<T> {
    return inTime(this.answer(mode, make));
  }

  private async answer<T>(mode: IDBTransactionMode, make: (stores: Stores) => T): Promise<T> {
    this.database ??= this.open();
    const transaction = (await this.database).transaction([PROJECTS, FILES], mode);
    const done = completed(transaction);
    const asked = make({ projects: transaction.objectStore(PROJECTS), files: transaction.objectStore(FILES) });
    transaction.commit();
    await done;
    return asked;
  }

  private async open(): Promise<IDBDatabase> {
    try {
      const request = this.factory().open(DATABASE, VERSION);
      request.addEventListener("upgradeneeded", ({ oldVersion }) => {
        const { result: database } = request;
        if (oldVersion !== 0) console.warn(`the browser storage of version ${oldVersion} is erased, with the songs that it kept`);
        for (const name of [...database.objectStoreNames]) database.deleteObjectStore(name);
        for (const name of [PROJECTS, FILES]) database.createObjectStore(name);
      });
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
