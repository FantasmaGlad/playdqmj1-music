import type { Context } from "./actions.ts";
import { setView } from "./actions.ts";
import { drawGrid } from "./draw/grid.ts";
import { drawKeys } from "./draw/keys.ts";
import { drawRuler, drawSettings, drawVelocities } from "./draw/lanes.ts";
import { drawOverview, overviewSteps } from "./draw/overview.ts";
import type { Palette } from "./draw/palette.ts";
import { trackColor } from "./draw/palette.ts";
import { onResize, Surface } from "./draw/surface.ts";
import type { Note, Setting, Track } from "./engine/contract.ts";
import { KEYS, STEPS_PER_BEAT } from "./engine/contract.ts";
import { SHOWN_RANGES } from "./engine/settings.ts";
import type { Text } from "../locales/text.ts";
import { fill } from "../locales/text.ts";
import { find } from "./ui/dom.ts";
import { showCut } from "./ui/edges.ts";
import type { Frame } from "./view/frame.ts";
import { scrollLimits, xOf } from "./view/geometry.ts";
import type { Model } from "./view/model.ts";
import { keyName, positionText } from "./view/time.ts";

const SURFACES = ["overview", "ruler", "keys", "note-grid", "velocity-lane", "setting-lane"] as const;
type SurfaceName = (typeof SURFACES)[number];

const NO_LOST: ReadonlySet<number> = new Set();
const HEAD_MARGIN = 0.1;

export class Stage {
  readonly surfaces: Readonly<Record<SurfaceName, Surface>>;
  private readonly model: Model;
  private readonly palette: Palette;
  private readonly root: HTMLElement;
  private readonly text: Text;
  private readonly heads: Readonly<Record<"overview" | "grid", HTMLElement>>;
  private readonly scroll: Readonly<Record<"left" | "top", HTMLInputElement>>;
  private setting: Setting | null = null;
  private sounding = "";

  constructor(root: HTMLElement, model: Model, palette: Palette, text: Text) {
    this.text = text;
    this.root = root;
    this.model = model;
    this.palette = palette;
    this.surfaces = Object.fromEntries(SURFACES.map((name) => [name, new Surface(find(root, name, HTMLCanvasElement))])) as Record<SurfaceName, Surface>;
    this.heads = { overview: find(root, "overview-head", HTMLElement), grid: find(root, "grid-head", HTMLElement) };
    this.scroll = { left: find(root, "left", HTMLInputElement), top: find(root, "top", HTMLInputElement) };
  }

  watch(frame: Frame, context: Context, run: (work: Promise<unknown>) => void): void {
    frame.on(["song", "scene", "draft", "budget"], () => this.drawEditor());
    frame.on(["song", "scene"], () => this.drawOverview());
    frame.on(["song", "scene", "transport"], () => this.drawSounding());
    frame.on(["song", "scene", "transport"], () => this.moveHeads());
    frame.on(["song", "view"], () => this.limitScroll());
    frame.on(["transport"], () => this.follow(context, run));
    onResize(Object.values(this.surfaces), window, () => {
      this.sounding = "";
      frame.mark("scene", "view");
    });
    const { canvas } = this.surfaces["note-grid"];
    for (const type of ["focus", "blur"]) canvas.addEventListener(type, () => frame.mark("draft"));
  }

  showSetting(setting: Setting | null): void {
    this.setting = setting;
    this.model.setDraft(this.model.draft);
  }

  gridSize(): { width: number; height: number } {
    const { width, height } = this.surfaces["note-grid"];
    return { width, height };
  }

  lowestTop(): number {
    return scrollLimits(this.model.view, this.gridSize(), 0).bottom;
  }

  private drawEditor(): void {
    const { model, palette, surfaces } = this;
    const { view, track, draft, budget } = model;
    const notes = track ? model.notesOf(track.id) : [];
    const color = trackColor(palette, model.song?.tracks.findIndex(({ id }) => id === track?.id) ?? 0);
    const lost = budget && track ? new Set(budget.lost.filter((note) => note.track === track.id).map(({ id }) => id)) : NO_LOST;
    const longest = notes.reduce((longer, { length }) => Math.max(longer, length), 0);
    const focused = document.activeElement === surfaces["note-grid"].canvas;
    drawGrid(surfaces["note-grid"], palette, { view, track, notes, longest, lost, lostColor: model.losesMore ? palette.alert : palette.muted, draft, color, focused });
    drawVelocities(surfaces["velocity-lane"], palette, view, this.drafted(notes), color);
    drawSettings(surfaces["setting-lane"], palette, view, this.shownSettings(track), SHOWN_RANGES[view.setting], color, track?.steps ?? 0);
    drawRuler(surfaces.ruler, palette, view);
  }

  private drafted(notes: readonly Note[]): readonly Note[] {
    const { added, hidden } = this.model.draft;
    if (added.length === 0 && hidden.size === 0) return notes;
    return [...notes.filter(({ id }) => !hidden.has(id)), ...added].sort((a, b) => a.at - b.at);
  }

  private shownSettings(track: Track | null): readonly Setting[] {
    const { setting } = this;
    const settings = track?.settings ?? [];
    return setting ? [...settings.filter(({ name, at }) => name !== setting.name || at !== setting.at), setting] : settings;
  }

  private drawOverview(): void {
    const { model, surfaces } = this;
    const { song, view } = model;
    if (!song) return;
    const scene = { song, view, shownTrack: model.track?.id ?? null, shownWidth: surfaces["note-grid"].width, notesOf: (id: number) => model.notesOf(id) };
    drawOverview(surfaces.overview, this.palette, scene);
  }

  private drawSounding(): void {
    const { view, track, transport } = this.model;
    const keys = transport?.voices.flatMap(({ track: id, key, level }) => (key !== null && id === track?.id && level > 0 ? [key] : [])) ?? [];
    const { width, height } = this.surfaces.keys;
    const shown = JSON.stringify([keys, view.top, view.key_height, width, height]);
    if (shown === this.sounding) return;
    this.sounding = shown;
    drawKeys(this.surfaces.keys, this.palette, view, new Set(keys), this.text.notes);
  }

  private moveHeads(): void {
    const { view, song, transport } = this.model;
    const at = transport?.at ?? 0;
    this.moveHead(this.heads.grid, xOf(view, at), this.surfaces["note-grid"].width);
    this.moveHead(this.heads.overview, song ? (at / overviewSteps(song)) * this.surfaces.overview.width : 0, this.surfaces.overview.width);
  }

  private moveHead(head: HTMLElement, x: number, width: number): void {
    head.hidden = x < 0 || x > width;
    head.style.transform = `translateX(${x}px)`;
  }

  private limitScroll(): void {
    const { view, track } = this.model;
    const { left, bottom } = scrollLimits(view, this.gridSize(), track?.steps ?? 0);
    const { width } = this.gridSize();
    showCut(this.surfaces["note-grid"].canvas, { above: view.top < KEYS, below: view.top > bottom, before: view.left > 0, after: view.left + width / view.step_width < (track?.steps ?? 0) });
    this.scroll.left.max = String(Math.max(1, Math.ceil(Math.max(left, view.left) / STEPS_PER_BEAT)) * STEPS_PER_BEAT);
    this.scroll.top.min = String(Math.floor(bottom));
    this.scroll.left.value = String(view.left);
    this.scroll.top.value = String(view.top);
    const [bar = "", beat = ""] = positionText(view.left, view.beats).split(".");
    const place = fill(this.text.cursor.empty, { key: keyName(Math.max(0, Math.ceil(view.top) - 1), this.text.notes), bar, beat });
    for (const scroll of Object.values(this.scroll)) scroll.setAttribute("aria-valuetext", place);
    this.root.dataset["tool"] = view.tool;
  }

  private follow(context: Context, run: (work: Promise<unknown>) => void): void {
    const { view, transport } = this.model;
    if (!transport || transport.state !== "playing" || !view.follow) return;
    const { width } = this.surfaces["note-grid"];
    const x = xOf(view, transport.at);
    if (x >= 0 && x <= width * (1 - HEAD_MARGIN)) return;
    run(setView(context, { left: Math.max(0, transport.at - (width * HEAD_MARGIN) / view.step_width) }));
  }
}
