import { RomCache } from "./cache.ts";
import type { RomReply, RomRequest } from "./protocol.ts";
import { describe, isRomRequest } from "./protocol.ts";

type WorkerScope = {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: RomReply, transfer: Transferable[]): void;
};

const COPY_LOCK = "playdqmj1-music.rom";
const LOCK_WAIT_MS = 30_000;

const scope = globalThis as unknown as WorkerScope;
const cache = new RomCache(navigator.storage);

async function serve(request: RomRequest): Promise<RomReply> {
  const { id } = request;
  if (request.kind === "open_cached") {
    const bytes = await cache.open();
    return bytes ? { id, kind: "rom", bytes: bytes.buffer } : { id, kind: "empty" };
  }
  await (request.kind === "keep" ? cache.keep(request.file) : cache.discard());
  return { id, kind: "done" };
}

scope.addEventListener("message", ({ data, origin }) => {
  if (origin !== "" || !isRomRequest(data)) {
    console.error("the ROM worker rejected a message");
    return;
  }
  navigator.locks.request(COPY_LOCK, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => serve(data)).then(
    (reply) => scope.postMessage(reply, reply.kind === "rom" ? [reply.bytes] : []),
    (error: unknown) => scope.postMessage({ id: data.id, kind: "error", detail: describe(error) }, []),
  );
});
