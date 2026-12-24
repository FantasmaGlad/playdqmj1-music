const PREFIX = "playdqmj1-music.song.";
const LAST_SONG = "playdqmj1-music.song";

export class ProjectLocks {
  private readonly held = new Map<string, () => Promise<unknown>>();
  private readonly asked = new Map<string, Promise<boolean>>();

  claim(id: string, patience: number): Promise<boolean> {
    if (this.held.has(id)) return Promise.resolve(true);
    const known = this.asked.get(id);
    if (known) return known;
    const asked = this.ask(id, patience).finally(() => this.asked.delete(id));
    this.asked.set(id, asked);
    return asked;
  }

  private async ask(id: string, patience: number): Promise<boolean> {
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
    await Promise.allSettled([this.asked.get(id)]);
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
