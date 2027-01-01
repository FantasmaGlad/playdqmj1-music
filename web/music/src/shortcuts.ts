import type { ActionName, Context } from "./actions.ts";
import { ACTIONS, addNotes, changeVelocity, moveCursor, movePoint, setView, updateNotes, walkNotes } from "./actions.ts";
import type { HelpKey } from "../locales/text.ts";
import { resized } from "./view/note-changes.ts";
import { clampField } from "./view/view.ts";

export type Press = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;
export type Shortcut = {
  readonly help: HelpKey;
  readonly keys: string;
  readonly action?: ActionName;
  readonly test: (press: Press) => boolean;
  readonly run: (context: Context, press: Press) => Promise<unknown>;
};

const act = (name: ActionName) => (context: Context): Promise<unknown> => ACTIONS[name].run(context, 0);
const plain = ({ ctrlKey, metaKey, altKey }: Press): boolean => !ctrlKey && !metaKey && !altKey;
const command = (letter: string, shifted = false) => ({ key, ctrlKey, metaKey, altKey, shiftKey }: Press): boolean =>
  (ctrlKey || metaKey) && !altKey && shiftKey === shifted && key.toLowerCase() === letter;
const code = (...codes: string[]) => (press: Press): boolean => plain(press) && codes.includes(press.code);
const key = (...keys: string[]) => (press: Press): boolean => plain(press) && keys.includes(press.key);

const sideways = ({ key: name }: Press): number => (name === "ArrowRight" ? 1 : name === "ArrowLeft" ? -1 : 0);
const upward = ({ key: name }: Press): number => (name === "ArrowUp" ? 1 : name === "ArrowDown" ? -1 : 0);
const shifted = (press: Press): boolean => plain(press) && press.shiftKey;

function placeNote(context: Context): Promise<unknown> {
  const { cursor_at: at, cursor_key, grid: length, velocity } = context.model.view;
  return addNotes(context, [{ at, key: cursor_key, velocity, length }]);
}

function goTo(context: Context, { key: name }: Press): Promise<unknown> {
  const at = name === "Home" ? 0 : (context.model.track?.steps ?? 0);
  return moveCursor(context, { cursor_at: clampField("cursor_at", at) });
}

export const SHORTCUTS: readonly Shortcut[] = [
  { help: "play_here", keys: "Shift+Space", action: "play_here", test: (press) => shifted(press) && press.key === " ", run: act("play_here") },
  { help: "play", keys: "Space", action: "play", test: key(" "), run: act("play") },
  { help: "undo", keys: "Ctrl+Z", action: "undo", test: command("z"), run: act("undo") },
  { help: "redo", keys: "Ctrl+Y, Ctrl+Shift+Z", action: "redo", test: (press) => command("y")(press) || command("z", true)(press), run: act("redo") },
  { help: "open", keys: "Ctrl+O", action: "choose_project", test: command("o"), run: act("choose_project") },
  { help: "export", keys: "Ctrl+E", action: "show_export", test: command("e"), run: act("show_export") },
  { help: "save", keys: "Ctrl+S", action: "save_project", test: command("s"), run: act("save_project") },
  { help: "copy", keys: "Ctrl+C", action: "copy", test: command("c"), run: act("copy") },
  { help: "cut", keys: "Ctrl+X", action: "cut", test: command("x"), run: act("cut") },
  { help: "paste", keys: "Ctrl+V", action: "paste", test: command("v"), run: act("paste") },
  { help: "all", keys: "Ctrl+A", action: "select_all", test: command("a"), run: act("select_all") },
  { help: "none", keys: "Escape", test: key("Escape"), run: (context) => setView(context, { selection: [] }) },
  { help: "tool_select", keys: "1", action: "tool_select", test: code("Digit1"), run: act("tool_select") },
  { help: "tool_draw", keys: "2", action: "tool_draw", test: code("Digit2"), run: act("tool_draw") },
  { help: "tool_erase", keys: "3", action: "tool_erase", test: code("Digit3"), run: act("tool_erase") },
  {
    help: "octave",
    keys: "Shift+Up, Shift+Down",
    test: (press) => shifted(press) && upward(press) !== 0,
    run: (context, press) => movePoint(context, 0, upward(press) * 12),
  },
  {
    help: "length",
    keys: "Shift+Left, Shift+Right",
    test: (press) => shifted(press) && sideways(press) !== 0,
    run: (context, press) => updateNotes(context, (notes) => resized(notes, sideways(press) * context.model.view.grid)),
  },
  {
    help: "move",
    keys: "Up, Down, Left, Right",
    test: key("ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"),
    run: (context, press) => movePoint(context, sideways(press), upward(press)),
  },
  { help: "place", keys: "Enter", test: key("Enter"), run: placeNote },
  { help: "delete", keys: "Delete, Backspace", action: "delete", test: key("Delete", "Backspace"), run: act("delete") },
  { help: "walk", keys: "PageUp, PageDown", test: key("PageUp", "PageDown"), run: (context, press) => walkNotes(context, press.key === "PageDown", press.shiftKey) },
  { help: "start", keys: "Home, End", test: key("Home", "End"), run: goTo },
  { help: "zoom_in", keys: "+", action: "zoom_in", test: key("+", "="), run: act("zoom_in") },
  { help: "zoom_out", keys: "-", action: "zoom_out", test: key("-"), run: act("zoom_out") },
  { help: "octave_down", keys: "X", action: "octave_down", test: code("KeyX"), run: act("octave_down") },
  { help: "octave_up", keys: "C", action: "octave_up", test: code("KeyC"), run: act("octave_up") },
  { help: "velocity", keys: "V, B", test: code("KeyV", "KeyB"), run: (context, press) => changeVelocity(context, press.code === "KeyB" ? 8 : -8) },
  { help: "help", keys: "?", action: "show_help", test: key("?"), run: act("show_help") },
];

export const keysOf = (name: ActionName): string | undefined => SHORTCUTS.find(({ action }) => action === name)?.keys.split(", ")[0];

const PIANO_CODES = [
  "KeyA", "KeyW", "KeyS", "KeyE", "KeyD", "KeyF", "KeyT", "KeyG", "KeyY", "KeyH", "KeyU", "KeyJ", "KeyK", "KeyO", "KeyL", "KeyP", "Semicolon", "Quote",
] as const;

export function pianoKey(code: string, octave: number): number | null {
  const index = (PIANO_CODES as readonly string[]).indexOf(code);
  const note = (octave + 1) * 12 + index;
  return index < 0 || note > 127 ? null : note;
}
