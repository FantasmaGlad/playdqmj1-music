export type MovableFileHandle = FileSystemFileHandle & { move(parent: FileSystemDirectoryHandle, name: string): Promise<void> };
export type SyncAccessHandle = { write(buffer: Uint8Array, options: { at: number }): number; flush(): void; close(): void };
export type SyncFileHandle = { createSyncAccessHandle(): Promise<SyncAccessHandle> };

type StorageCause = "NotFoundError" | "NoModificationAllowedError";

export async function tolerate<T>(access: Promise<T>, ...causes: StorageCause[]): Promise<T | null> {
  try {
    return await access;
  } catch (error) {
    if (error instanceof DOMException && causes.some((cause) => cause === error.name)) return null;
    throw error;
  }
}
