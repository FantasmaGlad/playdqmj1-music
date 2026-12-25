import type { Text } from "../locales/text.ts";
import { fill } from "../locales/text.ts";
import { textOf } from "../locales/index.ts";
import type { Context } from "./actions.ts";
import { newSong, replaceSong, setView } from "./actions.ts";
import type { Api } from "./api.ts";
import { pageApi } from "./api.ts";
import type { StoredProject } from "./autosave.ts";
import { Autosave, OPENINGS } from "./autosave.ts";
import { readPalette } from "./draw/palette.ts";
import type { AudioAssets } from "./engine/audio.ts";
import { AudioOutput } from "./engine/audio.ts";
import { RequestError } from "./engine/contract.ts";
import { WorkerEncoder } from "./engine/encoder.ts";
import type { Engine } from "./engine/session.ts";
import { Session } from "./engine/session.ts";
import { ExportTurns } from "./export-turns.ts";
import { keptChoice } from "./exports.ts";
import { errorText } from "./failure.ts";
import { browserFiles, Files } from "./files.ts";
import { listenHands } from "./hands.ts";
import { remember, remembered } from "./memory.ts";
import { pageMethods } from "./page-methods.ts";
import { ProjectLocks, tabMemory } from "./project-locks.ts";
import { askToLast, ProjectStore } from "./project-store.ts";
import { RomClient } from "./rom/client.ts";
import { RomLoader, Superseded } from "./rom/loader.ts";
import { describe } from "./rom/protocol.ts";
import { Stage } from "./stage.ts";
import { Controls } from "./ui/controls.ts";
import { find, setText } from "./ui/dom.ts";
import { Drawer } from "./ui/drawer.ts";
import { listenEdges } from "./ui/edges.ts";
import { ExportPanel } from "./ui/export-panel.ts";
import { SongList, TrackList } from "./ui/lists.ts";
import type { Drags } from "./input/drag.ts";
import { Menus } from "./ui/menus.ts";
import { Split } from "./ui/split.ts";
import { Tips } from "./ui/tips.ts";
import { listenToolbars } from "./ui/toolbars.ts";
import { Dialogs, KeptPanel, PlayerPanel, SongPanels } from "./ui/panels.ts";
import { Frame } from "./view/frame.ts";
import { centeredTop } from "./view/geometry.ts";
import { Model } from "./view/model.ts";
import type { Dialog } from "./view/view.ts";
import { DIALOGS } from "./view/view.ts";

const BUDGET_DELAY_MS = 300;
const EXPORT_TURN_MS = 8;
const EXPORT_CHOICE = "playdqmj1-music.export";
const MAX_PROJECT_BYTES = 16 << 20;

type WorkshopAssets = { readonly audio: AudioAssets; readonly romWorkerUrl: string; readonly encoderWorkerUrl: string };

export class Notice {
  private readonly places: ReadonlyMap<Dialog, HTMLElement>;
  private readonly close: HTMLElement;
  private place: Dialog = "none";
  private text = "";
  private isPassing = false;

  constructor(root: HTMLElement) {
    this.places = new Map(DIALOGS.map((name) => [name, find(root, name === "none" ? "notice-text" : `${name}-notice`, HTMLElement)]));
    this.close = find(root, "close-notice", HTMLElement);
  }

  say(text: string, dialog: Dialog = "none", isPassing = false): void {
    for (const [name, place] of this.places) setText(place, name === dialog ? text : "");
    this.close.hidden = text === "" || dialog !== "none";
    this.text = text;
    this.place = text === "" ? "none" : dialog;
    this.isPassing = isPassing && dialog !== "none";
  }

  get passes(): boolean {
    return this.isPassing;
  }

  follow(dialog: Dialog): boolean {
    if (this.place === "none" || this.place === dialog) return true;
    if (!this.isPassing) this.say(this.text, dialog);
    return !this.isPassing;
  }
}

export function stopCause({ errors }: Text, params: unknown): string | null {
  const { reason, message } = (params ?? {}) as { reason?: unknown; message?: unknown };
  if (typeof reason === "string" && Object.hasOwn(errors, reason)) return errors[reason as keyof Text["errors"]];
  return [message, reason].find((cause) => typeof cause === "string") ?? null;
}

export class Workshop {
  private readonly text: Text;
  private readonly notice: Notice;
  private readonly frame = new Frame((run) => requestAnimationFrame(run));
  private readonly session: Session;
  private readonly model: Model;
  private readonly files: Files;
  private readonly roms: RomLoader;
  private readonly autosave: Autosave;
  private readonly stage: Stage;
  private readonly context: Context;
  readonly api: Api;
  private readonly controls: Controls;
  private readonly drags: Drags;
  private readonly turns = new ExportTurns(() => this.advanceExport());
  private readingRom = false;
  private exporting = false;
  private budgetTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, engine: Engine, assets: WorkshopAssets, language: string, opened: Promise<void>) {
    this.text = textOf(language);
    this.notice = new Notice(root);
    const audio: AudioOutput = new AudioOutput(
      assets.audio,
      { report: (words) => this.heard(words), failed: (error) => this.silenced(error) },
    );
    this.session = new Session(engine, (message) => audio.send(message));
    this.model = new Model(this.session, this.frame);
    const inputs = { rom: find(root, "rom-input", HTMLInputElement), project: find(root, "project-input", HTMLInputElement) };
    this.files = new Files(this.session, this.model, browserFiles(document, inputs), { encoder: new WorkerEncoder(assets.encoderWorkerUrl), answered: () => this.advanceExport() });
    this.roms = new RomLoader(this.session, new RomClient(assets.romWorkerUrl), this.romEvents());
    this.autosave = new Autosave(this.session, this.model, {
      store: new ProjectStore(() => indexedDB),
      locks: new ProjectLocks(),
      tab: tabMemory,
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
      open: (project) => this.openKept(project),
      askToLast: () => askToLast(navigator.storage),
      isInHand: () => this.controls.isEdited || this.drags.isActive,
    });
    this.api = pageApi(this.session, pageMethods({ model: this.model, session: this.session, files: this.files, roms: this.roms, projects: this.autosave }), {
      before: (method) => {
        this.autosave.before(method);
        if (method === "transport.play") audio.check();
        if (method === "transport.play" || method === "transport.preview") audio.resume();
      },
      after: (method) => {
        this.requested(method);
        this.autosave.after(method);
      },
    }, opened);
    this.stage = new Stage(root, this.model, readPalette(getComputedStyle(document.documentElement)), this.text);
    this.context = { api: this.api, model: this.model, text: this.text, say: (words) => this.refuse(words), gridSize: () => this.stage.gridSize() };
    this.controls = new Controls(root, this.context, (work) => this.run(work), (refusal) => this.refuse(refusal));
    this.watch(root);
    this.follow();
    this.drags = this.listen(inputs);
    const split = new Split(root, this.drags, (change) => this.run(setView(this.context, change)));
    this.frame.on(["view", "song"], () => split.refresh(this.model.view));
    listenToolbars(root);
    listenEdges(root);
    new Tips(root);
    for (const type of ["pointerdown", "keydown"]) {
      window.addEventListener(type, () => {
        audio.resume();
        if (this.notice.passes) this.say("");
      }, { capture: true });
    }
  }

  async start(): Promise<void> {
    try {
      await this.begin();
    } catch (error) {
      this.say(fill(this.text.engine_failed, { cause: describe(error) }));
      throw error;
    }
  }

  private async begin(): Promise<void> {
    this.session.request({ method: "song.new", params: { title: this.text.song.untitled, bank: { source: "console" } } });
    for (const call of newSong(this.context).slice(1)) this.session.request(call);
    this.model.savedRevision = this.model.song?.revision ?? null;
    this.model.refreshTransport();
    this.model.refreshExport();
    this.autosave.begin();
    await this.roms.restore();
    await this.autosave.resume();
  }

  private openKept({ file, unsaved, opening }: StoredProject): void {
    this.session.request({ method: "song.open", params: { file } });
    this.requested("song.open");
    this.model.opening = opening;
    if (unsaved) this.model.savedRevision = null;
  }

  private say(text: string): void {
    this.tell(text, false);
  }

  private refuse(text: string): void {
    this.tell(text, true);
  }

  private tell(text: string, isPassing: boolean): void {
    this.notice.say(text, this.model.view.dialog, isPassing);
    this.model.setView({ notice: text !== "" });
  }

  run(work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (!(error instanceof Superseded)) this.refuse(errorText(this.text, error));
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
        this.say("");
        this.run(this.autosave.romOpened());
      },
      notKept: (error) => this.say(fill(this.text.rom.not_kept, { cause: describe(error) })),
      forgotten: () => this.say(this.text.rom.forgotten),
      storedFailed: (error) => this.say(fill(this.text.rom.stored_failed, { cause: describe(error) })),
    };
  }

  private requested(method: string): void {
    const from = OPENINGS[method];
    if (from === undefined) return;
    this.model.opened(from);
    this.model.savedRevision = this.model.song?.revision ?? null;
    this.say("");
    const { track } = this.model;
    const top = centeredTop(track ? this.model.notesOf(track.id) : [], this.model.view, this.stage.gridSize().height);
    this.model.setView({ track: null, left: 0, top, cursor_at: 0, selection: [] });
  }

  private silenced(error: unknown): void {
    this.say(errorText(this.text, error));
    this.model.silent = true;
    this.model.refreshTransport();
    if (this.model.transport?.state === "playing") this.run(this.api.request({ method: "transport.stop" }));
  }

  private heard(words: Uint32Array): void {
    this.session.report(words);
    this.model.refreshTransport();
  }

  private watch(root: HTMLElement): void {
    const { controls, frame, model, text } = this;
    const run = (work: Promise<unknown>): void => this.run(work);
    const menus = new Menus(root, () => model.view.menu, () => run(setView(this.context, { menu: "none" })));
    frame.on(["view"], () => menus.hideOld());
    const songs = new SongList(root, model, text);
    const drawer = new Drawer(root, (change) => run(setView(this.context, change)));
    frame.on(["view"], () => drawer.refresh(model.view));
    const tracks = new TrackList(root, model, text, (renaming) => run(setView(this.context, { renaming })));
    const player = new PlayerPanel(root, model, text);
    const panels = new SongPanels(root, model, text);
    const kept = new KeptPanel(root, model, text);
    const dialogs = new Dialogs(root, () => run(setView(this.context, { dialog: "none" })));
    const [settingBar, settingLane] = [find(root, "setting-bar", HTMLElement), this.stage.surfaces["setting-lane"].canvas];
    frame.on(["view", "kept"], () => kept.refresh());
    frame.on(["view"], () => {
      if (!this.notice.follow(model.view.dialog)) model.setView({ notice: false });
      if (!model.view.notice) this.notice.say("");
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
    this.watchExport(new ExportPanel(root, model, text));
    frame.on(["song", "view"], () => panels.refreshCursor());
    frame.on(["view", "song"], () => {
      setText(find(root, "replace-text", HTMLElement), fill(text.replace.text, { title: model.song?.title ?? "" }));
      dialogs.refresh(model.view.dialog);
    });
    frame.on(["rom", "song", "view", "transport", "export", "songs", "kept"], () => controls.refresh());
    frame.on(["view"], () => menus.refresh());
    this.stage.watch(frame, this.context, run);
  }

  private watchExport(panel: ExportPanel): void {
    const { frame, model } = this;
    const choice = (): string => JSON.stringify({ export_format: model.view.export_format, export_options: model.view.export_options });
    model.setView(keptChoice(remembered(EXPORT_CHOICE), model.formats));
    let kept = choice();
    frame.on(["view", "song", "transport"], () => {
      if (model.view.dialog === "export") model.refreshEstimate();
      panel.refresh();
      if (choice() === kept) return;
      kept = choice();
      remember(EXPORT_CHOICE, kept);
    });
    frame.on(["export"], () => panel.refreshState());
  }

  private changed(): void {
    clearTimeout(this.budgetTimer);
    this.budgetTimer = setTimeout(() => this.model.refreshBudget(), BUDGET_DELAY_MS);
  }

  private advanceExport(): void {
    this.exporting = true;
    const end = performance.now() + EXPORT_TURN_MS;
    do this.files.advanceExport();
    while (this.model.exported.state === "running" && !this.files.waits && performance.now() < end);
    this.model.refreshExport();
    this.exporting = this.model.exported.state === "running" && !this.files.waits;
    if (this.exporting) this.turns.next();
  }

  private follow(): void {
    this.session.on("export.changed", () => {
      if (this.exporting || this.model.exported.state !== "running") return;
      this.exporting = true;
      this.turns.next();
    });
    this.session.on("transport.changed", (params) => {
      const cause = stopCause(this.text, params);
      if (cause !== null) this.say(fill(this.text.song_stopped, { cause }));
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
      if (document.visibilityState === "hidden") this.autosave.leaving();
    });
    window.addEventListener("pagehide", () => this.autosave.leaving());
    window.addEventListener("beforeunload", (event) => {
      if (!this.autosave.leaving()) event.preventDefault();
    });
    return drags;
  }

  private async open(file: File, project: boolean): Promise<unknown> {
    if (!project) return this.api.loadRom(file);
    if (file.size > MAX_PROJECT_BYTES) throw new RequestError(-32602, `a project of ${file.size} bytes is too large`, "invalid_file");
    return replaceSong(this.context, [{ method: "song.open", params: { file: await file.text() } }]);
  }
}
