import type { ExportStatus } from "../../src/engine/contract.ts";
import type { StudioPage } from "./studio.ts";
import { expect, test } from "./studio.ts";

type Pace = { turns: number; images: number; waiting: number; mostWaiting: number; mostPieces: number; isCovered: boolean; hasTimers: boolean; isCounted: boolean };
type Paced = Window & { readonly pace: Pace };

const HELD_MS = 60_000;
const PIECES_IN_A_TURN = 8;

async function lengthen(studio: StudioPage, steps: number): Promise<void> {
  const [track] = (await studio.request<{ tracks: { id: number }[] }>("song.get")).tracks;
  await studio.request("note.add", { track: track?.id, notes: [{ at: 0, key: 60, velocity: 100, length: 480 }] });
  await studio.request("track.update", { track: track?.id, steps, loop_start: null });
}

function follow(heldMs: number): void {
  const pace: Pace = { turns: 0, images: 0, waiting: 0, mostWaiting: 0, mostPieces: 0, isCovered: false, hasTimers: true, isCounted: false };
  Object.assign(window, { pace });
  let reads = 0;
  const { postMessage, addEventListener } = MessagePort.prototype;
  MessagePort.prototype.postMessage = function (this: MessagePort, ...message: [never]) {
    pace.turns += 1;
    pace.waiting += 1;
    pace.mostWaiting = Math.max(pace.mostWaiting, pace.waiting);
    reads = 0;
    postMessage.apply(this, message);
  };
  MessagePort.prototype.addEventListener = function (this: MessagePort, type: string, listener: (event: Event) => void) {
    addEventListener.call(this, type, (event) => {
      pace.waiting -= 1;
      listener(event);
    });
  };
  const now = performance.now.bind(performance);
  performance.now = () => {
    if (!pace.isCounted) return now();
    pace.mostPieces = Math.max(pace.mostPieces, reads);
    reads += 1;
    return reads;
  };
  const { setTimeout: later, requestAnimationFrame: ask } = window;
  window.setTimeout = ((run: () => void, delay = 0) => later(run, pace.hasTimers ? delay : Math.max(heldMs, delay))) as never;
  const drawings = new Map<number, FrameRequestCallback>();
  let last = 0;
  window.requestAnimationFrame = (draw) => {
    drawings.set(++last, draw);
    return last;
  };
  window.cancelAnimationFrame = (id) => void drawings.delete(id);
  const image = (now: number): void => {
    ask(image);
    if (pace.isCovered) return;
    pace.images += 1;
    for (const [id, draw] of [...drawings]) if (drawings.delete(id)) draw(now);
  };
  ask(image);
}

async function openLong(studio: StudioPage, steps: number, change: Partial<Pace>): Promise<void> {
  await studio.page.addInitScript(follow, HELD_MS);
  await studio.open();
  await lengthen(studio, steps);
  await studio.request("view.set", { dialog: "export" });
  await studio.drawn();
  await studio.page.evaluate((given) => void Object.assign((window as unknown as Paced).pace, { turns: 0, images: 0, ...given }), change);
}

test("an export leaves the page its images, and tells how far it is", async ({ studio }) => {
  await openLong(studio, 9_600, { isCounted: true, hasTimers: false });
  const { extra, mostPieces, wrong, seen } = await studio.page.evaluate(() => new Promise<{ extra: number; mostPieces: number; wrong: string[]; seen: number }>((resolve) => {
    const { pace } = window as unknown as Paced;
    const [wrong, percents]: [string[], Set<string>] = [[], new Set()];
    const look = async (): Promise<void> => {
      const { state, progress } = (await window.playdqmj1Music?.request<ExportStatus>({ method: "export.status" })) ?? { state: "failed", progress: 0 };
      if (state !== "running") return resolve({ extra: pace.turns - pace.images, mostPieces: pace.mostPieces, wrong, seen: percents.size });
      const told = document.querySelector("#export-percent")?.textContent ?? "";
      percents.add(told);
      if (told !== "" && Math.abs(Number.parseInt(told, 10) - progress * 100) > 5) wrong.push(`${told} for ${progress}`);
      requestAnimationFrame(() => void look());
    };
    void window.playdqmj1Music?.request({ method: "export.start", params: { format: "wav" } }).then(look);
  }));
  expect(wrong).toEqual([]);
  expect(seen).toBeGreaterThan(20);
  expect(mostPieces).toBe(PIECES_IN_A_TURN);
  expect(extra).toBeLessThan(3);
});

test("an export started inside the cancelling of another one, in a hidden page, keeps to one turn at a time", async ({ studio }) => {
  await openLong(studio, 4_800, { hasTimers: false, isCovered: true });
  const { mostWaiting, cancelled } = await studio.page.evaluate(() => new Promise<{ mostWaiting: number; cancelled: number }>((resolve) => {
    const { pace } = window as unknown as Paced;
    Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
    const api = window.playdqmj1Music;
    let cancelled = 0;
    const start = (): void => void api?.request({ method: "export.start", params: { format: "wav" } });
    const cancel = (): void => void api?.request({ method: "export.cancel" });
    api?.on("export.changed", (params) => {
      const { state } = params as ExportStatus;
      if (state === "running" && cancelled < 3) queueMicrotask(cancel);
      if (state === "idle") {
        cancelled += 1;
        start();
      }
      if (state === "done") resolve({ mostWaiting: pace.mostWaiting, cancelled });
    });
    start();
  }));
  expect([mostWaiting, cancelled]).toEqual([1, 3]);
});

for (const [name, visibility] of [["hidden", "hidden"], ["covered, without an image,", "visible"]] as const) {
  test(`an export goes on while the page is ${name} and once it is back, one turn for each image`, async ({ studio }) => {
    await openLong(studio, 24_000, { hasTimers: visibility === "visible" });
    const saving = studio.page.waitForEvent("download");
    await studio.page.locator("#export").click();
    const seen = await studio.page.evaluate(async (state) => {
      const { pace } = window as unknown as Paced;
      const read = async (): Promise<ExportStatus> => (await window.playdqmj1Music?.request<ExportStatus>({ method: "export.status" })) ?? { state: "failed", progress: 0, bytes: 0 };
      const passed = async (progress: number): Promise<ExportStatus> => {
        const end = Date.now() + 20_000;
        let now = await read();
        while (now.state === "running" && now.progress < progress && Date.now() < end) {
          await new Promise<void>((resolve) => {
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => {
              pace.waiting -= 1;
              pace.turns -= 1;
              port1.close();
              resolve();
            };
            port2.postMessage(null);
          });
          now = await read();
        }
        return now;
      };
      const show = (value: string, isCovered: boolean): void => {
        Object.defineProperty(document, "visibilityState", { get: () => value, configurable: true });
        pace.isCovered = isCovered;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      const before = await passed(0.02);
      show(state, true);
      const away = await passed(before.progress + 0.1);
      const [turns, images] = [pace.turns, pace.images];
      show("visible", false);
      const back = await passed(Number.POSITIVE_INFINITY);
      return { wentOn: away.progress >= before.progress + 0.1, wasRunning: away.state, state: back.state, turns: pace.turns - turns, images: pace.images - images };
    }, visibility);
    expect(seen).toMatchObject({ wentOn: true, wasRunning: "running", state: "done" });
    expect(seen.turns).toBeGreaterThan(3);
    expect(seen.turns).toBeLessThanOrEqual(visibility === "hidden" ? seen.images + 2 : seen.images * 1.5 + 2);
    expect((await saving).suggestedFilename()).toBe("New song.wav");
  });
}
