import type { Context } from "./actions.ts";
import { addNotes, moveCursor, setView, showTrack } from "./actions.ts";
import { overviewSteps, trackAt } from "./draw/overview.ts";
import type { Gesture, Point } from "./input/drag.ts";
import { Drags } from "./input/drag.ts";
import { cursorOnGrid, pan, startOnGrid } from "./input/grid.ts";
import type { LaneHands } from "./input/lanes.ts";
import { startOnSetting, startOnVelocity } from "./input/lanes.ts";
import { Preview } from "./input/preview.ts";
import { turnWheel } from "./input/wheel.ts";
import { pianoKey, SHORTCUTS } from "./shortcuts.ts";
import type { Stage } from "./stage.ts";
import { atOf, keyOf } from "./view/geometry.ts";
import { snapNear } from "./view/time.ts";
import { clampField } from "./view/view.ts";

type Run = (work: Promise<unknown>) => void;
type Hands = { readonly context: Context; readonly stage: Stage; readonly preview: Preview; readonly run: Run };

const SLIDE_PIXELS = 4;

function sliding(from: Point, along: "x" | "y", { slide, tap }: { slide: (pixels: number) => void; tap: () => void }): Gesture {
  let isSliding = false;
  return {
    move(point) {
      const pixels = point[along] - from[along];
      isSliding ||= Math.abs(pixels) >= SLIDE_PIXELS;
      if (isSliding) slide(pixels);
    },
    end: () => {
      if (!isSliding) tap();
    },
    cancel: () => undefined,
  };
}

function onKeys({ context, preview, run, stage }: Hands): (point: Point) => Gesture {
  const { model } = context;
  return (start) => {
    const { top, key_height } = model.view;
    const release = (): void => preview.release("piano");
    preview.press("piano", keyOf(model.view, start.y));
    const slide = (pixels: number): void => {
      release();
      run(setView(context, { top: Math.max(stage.lowestTop(), clampField("top", top + pixels / key_height)) }));
    };
    return { ...sliding(start, "y", { slide, tap: release }), cancel: release };
  };
}

function onRuler({ context, run }: Hands): (point: Point) => Gesture {
  const { api, model } = context;
  return (start) => {
    const { left, step_width } = model.view;
    const tap = (): void => {
      const at = clampField("cursor_at", snapNear(atOf(model.view, start.x), start.alt ? 1 : model.view.grid));
      run(api.request({ method: "transport.seek", params: { at } }));
      run(setView(context, { cursor_at: at }));
    };
    return sliding(start, "x", { slide: (pixels) => run(setView(context, { left: clampField("left", left - pixels / step_width) })), tap });
  };
}

function onOverview({ context, run, stage }: Hands): (point: Point) => Gesture | null {
  const { model } = context;
  return (start) => {
    const { song } = model;
    if (!song) return null;
    const { width, height } = stage.surfaces.overview;
    const track = trackAt(song, height, start.y);
    if (track !== null && track !== model.track?.id) run(showTrack(context, track));
    const steps = overviewSteps(song);
    const shown = stage.gridSize().width / model.view.step_width;
    const at = (start.x / width) * steps - model.view.left;
    const grip = at >= 0 && at <= shown ? at : shown / 2;
    const show = ({ x }: Point): void => run(setView(context, { left: clampField("left", (x / width) * steps - grip) }));
    show(start);
    return { move: show, end: () => undefined, cancel: () => undefined };
  };
}

function isOccupied(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest("dialog, select, .menu, footer") || (target instanceof HTMLInputElement && target.type !== "checkbox")) return true;
  return (key === " " || key === "Enter") && target.matches("button, a, input") && target.matches(":focus-visible");
}

function writePlayed({ context }: Hands, key: number): Promise<unknown> {
  const { cursor_at: at, grid: length, velocity } = context.model.view;
  return addNotes(context, [{ at, key, velocity, length }]).then(() => moveCursor(context, { cursor_at: clampField("cursor_at", at + length), cursor_key: key }));
}

function listenKeyboard(view: Window, drags: Drags, hands: Hands): void {
  const { context, preview, run } = hands;
  view.addEventListener("keydown", (event) => {
    if (isOccupied(event.target, event.key) || event.isComposing) return;
    if (event.key === "Escape" && drags.cancel()) return;
    const key = event.ctrlKey || event.metaKey || event.altKey ? null : pianoKey(event.code, context.model.view.octave);
    if (key !== null) {
      event.preventDefault();
      if (event.repeat) return;
      preview.press(event.code, key);
      if (context.model.view.write) run(writePlayed(hands, key));
      return;
    }
    const shortcut = SHORTCUTS.find(({ test }) => test(event));
    if (!shortcut) return;
    event.preventDefault();
    run(shortcut.run(context, event));
  });
  view.addEventListener("keyup", (event) => {
    preview.release(event.code);
    if (event.key === " " && !isOccupied(event.target, event.key)) event.preventDefault();
  });
  view.addEventListener("blur", () => preview.releaseAll());
}

export function listenHands(view: Window, context: Context, stage: Stage, run: Run): Drags {
  const preview = new Preview(context, run);
  const hands: Hands = { context, stage, preview, run };
  const drags = new Drags();
  const { surfaces } = stage;
  const lane = (name: "velocity-lane" | "setting-lane"): LaneHands => ({
    context,
    run,
    height: () => surfaces[name].height,
    show: (setting) => stage.showSetting(setting),
  });
  const { canvas } = surfaces["note-grid"];
  drags.listen(canvas, (point) => startOnGrid(hands, point), (point) => pan(hands, point));
  drags.listen(surfaces.keys.canvas, onKeys(hands));
  drags.listen(surfaces.ruler.canvas, onRuler(hands));
  drags.listen(surfaces.overview.canvas, onOverview(hands));
  drags.listen(surfaces["velocity-lane"].canvas, (point) => startOnVelocity(lane("velocity-lane"), point));
  drags.listen(surfaces["setting-lane"].canvas, (point) => startOnSetting(lane("setting-lane"), point));
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons === 0) canvas.style.cursor = cursorOnGrid(context, event.offsetX, event.offsetY);
  });
  for (const name of ["note-grid", "ruler", "keys", "velocity-lane", "setting-lane"] as const) {
    surfaces[name].canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      run(turnWheel(context, event, name === "keys" ? 0 : event.offsetX, event.offsetY, stage.lowestTop()));
    }, { passive: false });
  }
  listenKeyboard(view, drags, hands);
  return drags;
}
