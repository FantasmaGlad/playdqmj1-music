import assert from "node:assert/strict";
import { test } from "node:test";
import type { RomStatus } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import { Session } from "../src/engine/session.ts";
import { readRom } from "../src/rom/bytes.ts";
import { RomLoader, Superseded } from "../src/rom/loader.ts";
import { isRomRequest, MAX_ROM_BYTES } from "../src/rom/protocol.ts";
import { Studio } from "./engine/studio.ts";

const blobOf = (size: number, reading: Promise<ArrayBuffer>): Blob => ({ size, arrayBuffer: () => reading }) as Blob;
const bytesOf = (text: string): ArrayBuffer => Uint8Array.from(text, (char) => char.charCodeAt(0)).buffer;

type Store = ConstructorParameters<typeof RomLoader>[1];

function loaded(store: Partial<Store>) {
  const said: string[] = [];
  const attached: string[] = [];
  class Heard extends Studio {
    override attach_rom(bytes: Uint8Array): string {
      attached.push(String.fromCharCode(...bytes));
      return super.attach_rom(bytes);
    }
  }
  const whole: Store = { openCached: async () => null, keep: async () => undefined, discard: async () => undefined, ...store };
  const loader = new RomLoader(new Session(new Heard(), () => undefined), whole, {
    reading: (busy) => said.push(busy ? "reading" : "read"),
    opened: (rom: RomStatus) => said.push(`opened ${rom.region}`),
    notKept: (error) => said.push(`not kept: ${String(error)}`),
    storedFailed: (error) => said.push(`stored failed: ${String(error)}`),
    forgotten: () => said.push("forgotten"),
  });
  return { loader, said, attached };
}

test("of two ROMs chosen in a row, the last one stays whichever is read first", async () => {
  const { promise, resolve } = Promise.withResolvers<ArrayBuffer>();
  const { loader, attached, said } = loaded({});
  const slow = loader.open(blobOf(8, promise));
  await loader.open(blobOf(8, Promise.resolve(bytesOf("FAKE TWO"))));
  resolve(bytesOf("FAKE ONE"));
  await assert.rejects(slow, (error) => error instanceof RequestError && error.reason === "busy");
  assert.deepEqual(attached, ["FAKE TWO"]);
  assert.deepEqual(said, ["reading", "reading", "opened EUR", "read"]);
});

test("a ROM forgotten while another one is read leaves neither", async () => {
  const { promise, resolve } = Promise.withResolvers<ArrayBuffer>();
  const kept: Blob[] = [];
  const { loader, attached, said } = loaded({ keep: async (file) => void kept.push(file) });
  const opening = loader.open(blobOf(8, promise));
  await loader.forget();
  resolve(bytesOf("FAKE ONE"));
  await assert.rejects(opening, Superseded);
  assert.deepEqual([attached, kept, said], [[], [], ["reading", "read", "forgotten"]]);
});

test("the copy of the last visit does not replace the ROM chosen meanwhile", async () => {
  const { promise, resolve } = Promise.withResolvers<Uint8Array>();
  const { loader, attached } = loaded({ openCached: () => promise });
  const restored = loader.restore();
  await loader.open(new Blob(["FAKE NEW"]));
  resolve(new Uint8Array(bytesOf("FAKE OLD")));
  await restored;
  assert.deepEqual(attached, ["FAKE NEW"]);
});

test("a ROM that the browser cannot keep, or give back, or forget, is told", async () => {
  const refuse = async (): Promise<never> => { throw new Error("no space"); };
  const { loader, said } = loaded({ keep: refuse, openCached: refuse, discard: refuse });
  await loader.restore();
  await loader.open(new Blob(["FAKE ROM"]));
  await Promise.resolve();
  await assert.rejects(loader.forget(), /no space/);
  assert.deepEqual(said, ["reading", "stored failed: Error: no space", "read", "reading", "opened EUR", "read", "not kept: Error: no space", "read"]);
  const working = loaded({});
  await working.loader.forget();
  assert.deepEqual(working.said, ["read", "forgotten"]);
});

test("a file larger than any ROM is refused before it is read", async () => {
  const never = (): Promise<ArrayBuffer> => assert.fail("the file is read");
  for (const size of [0, MAX_ROM_BYTES + 1]) await assert.rejects(readRom({ size, arrayBuffer: never } as unknown as Blob), /outside 1\.\./);
  await assert.rejects(readRom(blobOf(9, Promise.resolve(new ArrayBuffer(8)))), /read 8 of 9 bytes/);
});

test("the worker of the ROM knows its requests", () => {
  assert.ok(isRomRequest({ id: 1, kind: "keep", file: new Blob([]) }));
  for (const value of [null, {}, { id: 1, kind: "keep" }, { id: "1", kind: "discard" }, { id: 1, kind: "erase" }]) assert.equal(isRomRequest(value), false);
});
