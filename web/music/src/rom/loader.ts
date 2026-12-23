import type { RomStatus } from "../engine/contract.ts";
import type { Session } from "../engine/session.ts";
import { readRom } from "./bytes.ts";
import type { RomClient } from "./client.ts";

export type RomEvents = {
  reading(busy: boolean): void;
  opened(rom: RomStatus): void;
  notKept(error: unknown): void;
  storedFailed(error: unknown): void;
};

export class RomLoader {
  private readonly session: Session;
  private readonly store: Pick<RomClient, "openCached" | "keep" | "discard">;
  private readonly events: RomEvents;
  private turn = 0;

  constructor(session: Session, store: Pick<RomClient, "openCached" | "keep" | "discard">, events: RomEvents) {
    this.session = session;
    this.store = store;
    this.events = events;
  }

  async restore(): Promise<void> {
    const turn = ++this.turn;
    this.events.reading(true);
    try {
      const bytes = await this.store.openCached();
      if (bytes && turn === this.turn) this.events.opened(this.session.attachRom(bytes));
    } catch (error) {
      if (turn === this.turn) this.events.storedFailed(error);
    } finally {
      if (turn === this.turn) this.events.reading(false);
    }
  }

  async open(file: Blob): Promise<RomStatus> {
    const turn = ++this.turn;
    this.events.reading(true);
    try {
      const rom = this.session.attachRom(await readRom(file));
      this.events.opened(rom);
      void this.store.keep(file).catch((error: unknown) => this.events.notKept(error));
      return rom;
    } finally {
      if (turn === this.turn) this.events.reading(false);
    }
  }

  forget(): Promise<void> {
    return this.store.discard();
  }
}
