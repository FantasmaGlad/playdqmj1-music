const PREFIX = "playdqmj1-music.song.";
const LAST_SONG = "playdqmj1-music.song";

export class ProjectLocks {
  private readonly held = new Map<string, () => Promise<unknown>>();

  async claim(id: string, patience: number): Promise<boolean> {
    if (this.held.has(id)) return true;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const options: LockOptions = patience > 0 ? { signal: AbortSignal.timeout(patience) } : { ifAvailable: true };
    const kept: Promise<unknown> = navigator.locks.request(PREFIX + id, options, (lock) => {
      resolve(lock !== null);
      return lock && new Promise<void>((release) => {
        this.held.set(id, () => {
          release();
          return kept;
        });
      });
    });
    try {
      return await Promise.race([promise, kept.then(() => false)]);
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") return false;
      throw error;
    }
  }

  async release(id: string): Promise<void> {
    const release = this.held.get(id);
    this.held.delete(id);
    await release?.();
  }

  async taken(): Promise<ReadonlySet<string>> {
    const { held = [] } = await navigator.locks.query();
    return new Set(held.flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : [])));
  }
}

export const tabMemory = {
  last(): string | null {
    try {
      return sessionStorage.getItem(LAST_SONG);
    } catch (error) {
      console.warn(error);
      return null;
    }
  },
  remember(id: string): void {
    try {
      sessionStorage.setItem(LAST_SONG, id);
    } catch (error) {
      console.warn(error);
    }
  },
};
