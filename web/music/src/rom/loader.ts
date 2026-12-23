import type { RomStatus } from "../engine/contract.ts";
import { RequestError } from "../engine/contract.ts";
import type { Session } from "../engine/session.ts";
import { readRom } from "./bytes.ts";
import type { RomClient } from "./client.ts";

export type RomEvents = {
  reading(busy: boolean): void;
  opened(rom: RomStatus): void;
  notKept(error: unknown): void;
  storedFailed(error: unknown): void;
  forgotten(): void;
};

export class Superseded extends RequestError {
  constructor() {
    super(-32000, "another choice was made since", "busy");
  }
}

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
      const bytes = await readRom(file);
      if (turn !== this.turn) throw new Superseded();
      const rom = this.session.attachRom(bytes);
      this.events.opened(rom);
      void this.store.keep(file).catch((error: unknown) => this.events.notKept(error));
      return rom;
    } finally {
      if (turn === this.turn) this.events.reading(false);
    }
  }

  async forget(): Promise<void> {
    this.turn += 1;
    this.events.reading(false);
    await this.store.discard();
    this.events.forgotten();
  }
}
