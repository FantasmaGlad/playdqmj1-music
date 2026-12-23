import type { Text } from "../locales/text.ts";
import { fill } from "../locales/text.ts";
import { textOf } from "../locales/index.ts";
import type { Context } from "./actions.ts";
import { newSong, replaceSong, setView } from "./actions.ts";
import type { Api } from "./api.ts";
import { pageApi } from "./api.ts";
import { Autosave } from "./autosave.ts";
import { readPalette } from "./draw/palette.ts";
import type { AudioAssets } from "./engine/audio.ts";
import { AudioOutput } from "./engine/audio.ts";
import { RequestError } from "./engine/contract.ts";
import type { Engine } from "./engine/session.ts";
import { Session } from "./engine/session.ts";
import { browserFiles, Files } from "./files.ts";
import { listenHands } from "./hands.ts";
import { pageMethods } from "./page-methods.ts";
import type { Slot, StoredProject } from "./project-store.ts";
import { ProjectStore } from "./project-store.ts";
import { RomClient } from "./rom/client.ts";
import { RomLoader } from "./rom/loader.ts";
import { describe } from "./rom/protocol.ts";
import { Stage } from "./stage.ts";
import { Controls } from "./ui/controls.ts";
import { find, setText } from "./ui/dom.ts";
import { SongList, TrackList } from "./ui/lists.ts";
import type { Drags } from "./input/drag.ts";
import { Menus } from "./ui/menus.ts";
import { Split } from "./ui/split.ts";
import { Tips } from "./ui/tips.ts";
import { listenToolbars } from "./ui/toolbars.ts";
import { Dialogs, PlayerPanel, SongPanels } from "./ui/panels.ts";
import { Frame } from "./view/frame.ts";
import { centeredTop } from "./view/geometry.ts";
import type { Opening, Waiting } from "./view/model.ts";
import { Model } from "./view/model.ts";

const BUDGET_DELAY_MS = 300;
const EXPORT_TURN_MS = 8;
const MAX_PROJECT_BYTES = 16 << 20;
const OPENINGS: Readonly<Record<string, Opening["from"]>> = { "song.new": "new", "song.open": "file", "song.open_game": "game" };

export type WorkshopAssets = { readonly audio: AudioAssets; readonly romWorkerUrl: string };

export class Notice {
  private readonly panel: HTMLElement;
  private readonly message: HTMLElement;
  private readonly waiting: HTMLElement;

  constructor(root: HTMLElement) {
    this.panel = find(root, "notice", HTMLElement);
    this.message = find(root, "notice-text", HTMLElement);
    this.waiting = find(root, "open-waiting", HTMLElement);
  }

  say(text: string, waiting = false): void {
    setText(this.message, text);
    this.panel.hidden = text === "";
    this.waiting.hidden = !waiting;
  }
}

function errorText(text: Text, error: unknown): string {
  const known = error instanceof RequestError && error.reason !== null && Object.hasOwn(text.errors, error.reason);
  return fill(known ? text.errors[error.reason as keyof Text["errors"]] : text.errors.other, { cause: describe(error) });
}

export class Workshop {
  private readonly text: Text;
  private readonly notice: Notice;
  private readonly frame = new Frame((run) => requestAnimationFrame(run));
  private readonly session: Session;
  private readonly model: Model;
  private readonly roms: RomLoader;
  private readonly store = new ProjectStore(indexedDB);
  private readonly autosave: Autosave;
  private readonly stage: Stage;
  private readonly context: Context;
  readonly api: Api;
  private readingRom = false;
  private exporting = false;
  private budgetTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, engine: Engine, assets: WorkshopAssets, language: string) {
    this.text = textOf(language);
    this.notice = new Notice(root);
    const audio: AudioOutput = new AudioOutput(
      assets.audio,
      { report: (words) => this.heard(words), failed: (error) => this.notice.say(fill(this.text.sound_failed, { cause: describe(error) })) },
    );
    this.session = new Session(engine, (message) => audio.send(message));
    this.model = new Model(this.session, this.frame);
    const inputs = { rom: find(root, "rom-input", HTMLInputElement), project: find(root, "project-input", HTMLInputElement) };
    const files = new Files(this.session, this.model, browserFiles(document, inputs));
    this.roms = new RomLoader(this.session, new RomClient(assets.romWorkerUrl), this.romEvents());
    this.api = pageApi(this.session, pageMethods({ model: this.model, session: this.session, files, roms: this.roms }), {
      before: (method) => {
        if (method === "transport.play" || method === "transport.preview") audio.resume();
        if (method === "export.start") files.forgetExport();
      },
      after: (method, params) => this.requested(method, params),
    });
    this.stage = new Stage(root, this.model, readPalette(getComputedStyle(document.documentElement)), this.text.notes);
    this.context = { api: this.api, model: this.model, text: this.text, gridSize: () => this.stage.gridSize() };
    this.autosave = new Autosave(this.session, this.model, this.store, (error) => console.warn(describe(error)));
    this.watch(root, language);
    this.follow();
    const drags = this.listen(inputs);
    const split = new Split(root, drags, (change) => this.run(setView(this.context, change)));
    this.frame.on(["view", "song"], () => split.refresh(this.model.view));
    listenToolbars(root);
    new Tips(root);
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, () => audio.resume(), { capture: true });
  }

  async start(): Promise<void> {
    this.session.request({ method: "song.new", params: { title: this.text.song.untitled, bank: { source: "console" } } });
    for (const call of newSong(this.context).slice(1)) this.session.request(call);
    this.model.savedRevision = this.model.song?.revision ?? null;
    this.model.refreshTransport();
    this.model.refreshExport();
    const [current, waiting] = await Promise.all([this.stored("current"), this.stored("waiting")]);
    await this.roms.restore();
    if (current && !this.model.unsaved) await this.restore(current);
    if (waiting && this.model.waiting === null) this.wait(waiting);
  }

  private stored(slot: Slot): Promise<StoredProject | null> {
    return this.store.read(slot).catch((error: unknown) => {
      console.warn(describe(error));
      return null;
    });
  }

  private async restore({ file, unsaved, opening }: StoredProject): Promise<void> {
    try {
      this.session.request({ method: "song.open", params: { file } });
      this.requested("song.open", {});
      this.model.opening = opening;
      if (unsaved) this.model.savedRevision = null;
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      if (error.reason !== "no_rom") {
        this.notice.say(errorText(this.text, error));
        return;
      }
      await this.store.write("waiting", { file, unsaved, opening });
      this.wait({ file, opening });
    }
  }

  private wait(waiting: Waiting): void {
    this.model.waiting = waiting;
    if (this.model.rom.loaded) this.offerWaiting(waiting);
    else this.notice.say(this.text.waiting);
  }

  run(work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      this.notice.say(errorText(this.text, error));
      this.frame.mark("song", "view");
    });
  }

  private romEvents(): ConstructorParameters<typeof RomLoader>[2] {
    return {
      reading: (busy) => {
        this.readingRom = busy;
        this.frame.mark("rom");
      },
      opened: (rom) => {
        this.model.setRom(rom);
        this.notice.say("");
        if (this.model.waiting !== null) this.offerWaiting(this.model.waiting);
      },
      notKept: (error) => this.notice.say(fill(this.text.rom.not_kept, { cause: describe(error) })),
      storedFailed: (error) => this.notice.say(fill(this.text.rom.stored_failed, { cause: describe(error) })),
    };
  }

  private offerWaiting({ file }: Waiting): void {
    if (this.model.unsaved) {
      this.notice.say(this.text.waiting_ready, true);
      return;
    }
    this.run(this.api.request({ method: "song.open", params: { file } }));
  }

  private waitingOpened({ opening }: Waiting): void {
    this.model.opening = opening;
    this.model.waiting = null;
    this.model.savedRevision = null;
    this.store.remove("waiting").catch((error: unknown) => console.warn(describe(error)));
  }

  private requested(method: string, params: Record<string, unknown>): void {
    const from = OPENINGS[method];
    if (from === undefined) return;
    this.model.opened(from);
    this.model.savedRevision = this.model.song?.revision ?? null;
    this.notice.say("");
    const { waiting } = this.model;
    if (method === "song.open" && waiting !== null && params["file"] === waiting.file) this.waitingOpened(waiting);
    const { track } = this.model;
    const top = centeredTop(track ? this.model.notesOf(track.id) : [], this.model.view, this.stage.gridSize().height);
    this.model.setView({ track: null, left: 0, top, cursor_at: 0, selection: [] });
  }

  private heard(words: Uint32Array): void {
    this.session.report(words);
    this.model.refreshTransport();
  }

  private watch(root: HTMLElement, language: string): void {
    const { frame, model, text } = this;
    const run = (work: Promise<unknown>): void => this.run(work);
    const controls = new Controls(root, this.context, run);
    const songs = new SongList(root, model, text);
    const tracks = new TrackList(root, model, text, (renaming) => run(setView(this.context, { renaming })));
    const player = new PlayerPanel(root, model, text);
    const panels = new SongPanels(root, model, text, language);
    const dialogs = new Dialogs(root, () => run(setView(this.context, { dialog: "none" })));
    const [settingBar, settingLane] = [find(root, "setting-bar", HTMLElement), this.stage.surfaces["setting-lane"].canvas];
    frame.on(["view"], () => {
      tracks.refresh();
      settingBar.hidden = !model.view.settings;
      settingLane.hidden = !model.view.settings;
    });
    frame.on(["song"], () => {
      tracks.refresh();
      root.style.setProperty("--rows", String(Math.max(1, model.song?.tracks.length ?? 0)));
      this.changed();
    });
    frame.on(["songs", "view"], () => songs.refresh());
    frame.on(["songs"], () => songs.refreshBanks());
    frame.on(["transport", "song", "view"], () => player.refresh());
    frame.on(["rom"], () => panels.refreshRom(this.readingRom));
    frame.on(["budget"], () => panels.refreshBudget());
    frame.on(["export"], () => panels.refreshExport());
    frame.on(["song", "view"], () => panels.refreshCursor());
    frame.on(["view", "song"], () => {
      setText(find(root, "replace-text", HTMLElement), fill(text.replace.text, { title: model.song?.title ?? "" }));
      dialogs.refresh(model.view.dialog);
    });
    frame.on(["rom", "song", "view", "transport", "export", "songs"], () => controls.refresh());
    const menus = new Menus(root, () => model.view.menu, () => run(setView(this.context, { menu: "none" })));
    frame.on(["view"], () => menus.refresh());
    this.stage.watch(frame, this.context, run);
  }

  private changed(): void {
    clearTimeout(this.budgetTimer);
    this.budgetTimer = setTimeout(() => this.model.refreshBudget(), BUDGET_DELAY_MS);
    this.autosave.later();
  }

  private advanceExport(): void {
    const end = performance.now() + EXPORT_TURN_MS;
    do this.model.refreshExport();
    while (this.model.exported.state === "running" && performance.now() < end);
    this.exporting = this.model.exported.state === "running";
    if (this.exporting) setTimeout(() => this.advanceExport());
  }

  private follow(): void {
    this.session.on("export.changed", () => {
      if (this.exporting || this.model.exported.state !== "running") return;
      this.exporting = true;
      setTimeout(() => this.advanceExport());
    });
    this.session.on("transport.changed", (params) => {
      const { reason } = (params ?? {}) as { reason?: unknown };
      if (typeof reason === "string") this.notice.say(fill(this.text.song_stopped, { cause: reason }));
    });
  }

  private listen(inputs: Record<"rom" | "project", HTMLInputElement>): Drags {
    const drags = listenHands(window, this.context, this.stage, (work) => this.run(work));
    for (const input of Object.values(inputs)) {
      input.addEventListener("change", () => {
        const [file] = input.files ?? [];
        input.value = "";
        if (file) this.run(this.open(file, input === inputs.project));
      });
    }
    window.addEventListener("dragover", (event) => event.preventDefault());
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      const [file] = event.dataTransfer?.files ?? [];
      if (file) this.run(this.open(file, file.name.toLowerCase().endsWith(".json")));
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && this.autosave.pending()) this.autosave.now();
    });
    return drags;
  }

  private async open(file: File, project: boolean): Promise<unknown> {
    if (!project) return this.api.loadRom(file);
    if (file.size > MAX_PROJECT_BYTES) throw new RequestError(-32602, `a project of ${file.size} bytes is too large`, "invalid_file");
    return replaceSong(this.context, [{ method: "song.open", params: { file: await file.text() } }]);
  }
}
