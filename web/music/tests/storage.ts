import type { AutosaveParts } from "../src/autosave.ts";

export type FakeTab = Omit<AutosaveParts, "open"> & { readonly close: () => void };

function labelOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const { file: _, ...label } = value as { file?: unknown };
  return label;
}

export class FakeBrowser {
  readonly records = new Map<string, unknown>();
  refusal: Error | null = null;
  asked = 0;
  private readonly held = new Map<string, FakeTab>();
  private clock = 0;
  private names = 0;

  tab(last: string | null = null): FakeTab {
    const memory = { last };
    const tab: FakeTab = {
      store: {
        all: () => this.answer(() => [...this.records].map(([id, value]) => ({ id, value: labelOf(value) }))),
        read: (id) => this.answer(() => structuredClone(this.records.get(id))),
        write: (id, project) => this.answer(() => void this.records.set(id, structuredClone(project))),
        remove: (id) => this.answer(() => void this.records.delete(id)),
      },
      locks: {
        claim: async (id) => {
          const holder = this.held.get(id) ?? tab;
          if (holder === tab) this.held.set(id, tab);
          return holder === tab;
        },
        release: async (id) => void this.held.delete(id),
        taken: async () => new Set(this.held.keys()),
      },
      tab: { last: () => memory.last, remember: (id) => { memory.last = id; } },
      newId: () => `song-${++this.names}`,
      now: () => ++this.clock,
      askToLast: async () => { this.asked += 1; },
      isInHand: () => false,
      close: () => {
        for (const [id, holder] of [...this.held]) if (holder === tab) this.held.delete(id);
      },
    };
    return tab;
  }

  titles(): string[] {
    return [...this.records.values()].map((value) => (value as { title: string }).title).sort();
  }

  private async answer<T>(run: () => T): Promise<T> {
    if (this.refusal) throw this.refusal;
    return run();
  }
}
