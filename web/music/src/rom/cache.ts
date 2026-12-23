import { digest, readRom } from "./bytes.ts";
import type { MovableFileHandle, SyncAccessHandle, SyncFileHandle } from "./opfs.ts";
import { tolerate } from "./opfs.ts";
import { parseRecordName, recordName, ROM_SLICE_BYTES } from "./protocol.ts";

const PART_FILE = "dqmj1-rom.part";
const MIB = 1 << 20;

type StoredFile = { readonly name: string; readonly file: File };

async function remove(root: FileSystemDirectoryHandle, name: string): Promise<void> {
  await tolerate(root.removeEntry(name), "NotFoundError", "NoModificationAllowedError");
}

async function storedFiles(root: FileSystemDirectoryHandle): Promise<StoredFile[]> {
  const found: StoredFile[] = [];
  for await (const [name, handle] of root.entries()) {
    if (handle.kind !== "file" || !parseRecordName(name)) continue;
    const file = await tolerate((handle as FileSystemFileHandle).getFile(), "NotFoundError");
    if (file) found.push({ name, file });
  }
  return found.sort((a, b) => b.file.lastModified - a.file.lastModified);
}

function writeSlices(access: SyncAccessHandle, bytes: Uint8Array): void {
  try {
    for (let offset = 0; offset < bytes.length; offset += ROM_SLICE_BYTES) {
      const slice = bytes.subarray(offset, offset + ROM_SLICE_BYTES);
      if (access.write(slice, { at: offset }) !== slice.length) throw new Error(`short write at ${offset}`);
    }
    access.flush();
  } finally {
    access.close();
  }
}

export class RomCache {
  private readonly storage: StorageManager;

  constructor(storage: StorageManager) {
    this.storage = storage;
  }

  async open(): Promise<Uint8Array<ArrayBuffer> | null> {
    const root = await this.storage.getDirectory();
    await remove(root, PART_FILE);
    const [stored] = await storedFiles(root);
    if (!stored) return null;
    const bytes = stored.file.size === parseRecordName(stored.name)?.size ? await readRom(stored.file) : null;
    if (bytes && recordName({ size: bytes.length, sha256: await digest(bytes) }) === stored.name) return bytes;
    await remove(root, stored.name);
    throw new Error("the stored copy does not match its SHA-256 digest and was removed");
  }

  async keep(file: Blob): Promise<void> {
    const root = await this.storage.getDirectory();
    const bytes = await readRom(file);
    const name = recordName({ size: bytes.length, sha256: await digest(bytes) });
    const present = (await storedFiles(root)).some((stored) => stored.name === name && stored.file.size === bytes.length);
    if (!present) await this.write(root, name, bytes);
    for (const stored of await storedFiles(root)) if (stored.name !== name) await remove(root, stored.name);
  }

  async discard(): Promise<void> {
    const root = await this.storage.getDirectory();
    await remove(root, PART_FILE);
    for (const { name } of await storedFiles(root)) await remove(root, name);
    if ((await storedFiles(root)).length > 0) throw new Error("the browser still holds the copy of the ROM");
  }

  private async write(root: FileSystemDirectoryHandle, name: string, bytes: Uint8Array): Promise<void> {
    await this.requireSpace(bytes.length);
    const part = await root.getFileHandle(PART_FILE, { create: true });
    const access = await (part as unknown as SyncFileHandle).createSyncAccessHandle();
    try {
      writeSlices(access, bytes);
      await (part as MovableFileHandle).move(root, name);
    } catch (error) {
      await remove(root, PART_FILE);
      throw error;
    }
  }

  private async requireSpace(size: number): Promise<void> {
    const { quota, usage } = await this.storage.estimate();
    if (quota === undefined || usage === undefined || quota - usage >= size) return;
    const free = Math.max(0, Math.floor((quota - usage) / MIB));
    throw new Error(`${Math.ceil(size / MIB)} MiB needed, ${free} MiB available in this browser`);
  }
}
