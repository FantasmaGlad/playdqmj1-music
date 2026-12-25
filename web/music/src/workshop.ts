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
import { AudioOutput, SoundFailure } from "./engine/audio.ts";
import { RequestError } from "./engine/contract.ts";
import type { Engine } from "./engine/session.ts";
import { Session } from "./engine/session.ts";
import { browserFiles, Files } from "./files.ts";
import { listenHands } from "./hands.ts";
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
const MAX_PROJECT_BYTES = 16 << 20;

type WorkshopAssets = { readonly audio: AudioAssets; readonly romWorkerUrl: string };

export class Notice {
  private readonly places: ReadonlyMap<Dialog, HTMLElement>;
  private readonly close: HTMLElement;
  private place: Dialog = "none";

  constructor(root: HTMLElement) {
    this.places = new Map(DIALOGS.map((name) => [name, find(root, name === "none" ? "notice-text" : `${name}-notice`, HTMLElement)]));
    this.close = find(root, "close-notice", HTMLElement);
  }

  say(text: string, dialog: Dialog = "none"): void {
    for (const [name, place] of this.places) setText(place, name === dialog ? text : "");
    this.close.hidden = text === "" || dialog !== "none";
    this.place = text === "" ? "none" : dialog;
  }

  get dialog(): Dialog {
    return this.place;
  }
}

function errorText(text: Text, error: unknown): string {
  if (error instanceof SoundFailure) return fill(text.sound_failed, { cause: error.message });
  const known = error instanceof RequestError && error.reason !== null && Object.hasOwn(text.errors, error.reason);
  return fill(known ? text.errors[error.reason as keyof Text["errors"]] : text.errors.other, { cause: describe(error) });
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
  private readonly turns = new MessageChannel();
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
    this.files = new Files(this.session, this.model, browserFiles(document, inputs));
    this.roms = new RomLoader(this.session, new RomClient(assets.romWorkerUrl), this.romEvents());
    this.autosave = new Autosave(this.session, this.model, {
      store: new ProjectStore(() => indexedDB),
      locks: new ProjectLocks(),
      tab: tabMemory,
      newId: () => crypto.randomUUID(),
      now: () => Date.now(),
      open: (project) => this.openKept(project),
      askToLast: () => askToLast(navigator.storage),
    });
    this.api = pageApi(this.session, pageMethods({ model: this.model, session: this.session, files: this.files, roms: this.roms, projects: this.autosave }), {
      before: (method) => {
        this.autosave.before(method);
        if (method === "transport.play") audio.check();
        if (method === "transport.play" || method === "transport.preview") audio.resume();
      },
      after: (method) => {
        this.requested(method);
        if (method === "export.start") this.files.exportStarted();
        this.autosave.after(method);
      },
    }, opened);
    this.stage = new Stage(root, this.model, readPalette(getComputedStyle(document.documentElement)), this.text);
    this.context = { api: this.api, model: this.model, text: this.text, say: (words) => this.say(words), gridSize: () => this.stage.gridSize() };
    this.watch(root, language);
    this.follow();
    const drags = this.listen(inputs);
    const split = new Split(root, drags, (change) => this.run(setView(this.context, change)));
    this.frame.on(["view", "song"], () => split.refresh(this.model.view));
    listenToolbars(root);
    listenEdges(root);
    new Tips(root);
    for (const type of ["pointerdown", "keydown"]) {
      window.addEventListener(type, () => {
        audio.resume();
        if (this.notice.dialog !== "none") this.say("");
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
    this.notice.say(text, this.model.view.dialog);
    this.model.setView({ notice: text !== "" });
  }

  run(work: Promise<unknown>): void {
    work.catch((error: unknown) => {
      if (!(error instanceof Superseded)) this.say(errorText(this.text, error));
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
    if (this.model.exported.state !== "idle") this.session.request({ method: "export.cancel" });
    this.files.forgetExport();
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

  private watch(root: HTMLElement, language: string): void {
    const { frame, model, text } = this;
    const run = (work: Promise<unknown>): void => this.run(work);
    const controls = new Controls(root, this.context, run, (refusal) => this.say(refusal));
    const menus = new Menus(root, () => model.view.menu, () => run(setView(this.context, { menu: "none" })));
    frame.on(["view"], () => menus.hideOld());
    const songs = new SongList(root, model, text);
    const drawer = new Drawer(root, (change) => run(setView(this.context, change)));
    frame.on(["view"], () => drawer.refresh(model.view));
    const tracks = new TrackList(root, model, text, (renaming) => run(setView(this.context, { renaming })));
    const player = new PlayerPanel(root, model, text);
    const panels = new SongPanels(root, model, text, language);
    const kept = new KeptPanel(root, model, text);
    const dialogs = new Dialogs(root, () => run(setView(this.context, { dialog: "none" })));
    const [settingBar, settingLane] = [find(root, "setting-bar", HTMLElement), this.stage.surfaces["setting-lane"].canvas];
    frame.on(["view", "kept"], () => kept.refresh());
    frame.on(["view"], () => {
      if (this.notice.dialog !== "none" && this.notice.dialog !== model.view.dialog) model.setView({ notice: false });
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
    frame.on(["export"], () => panels.refreshExport());
    frame.on(["song", "view"], () => panels.refreshCursor());
    frame.on(["view", "song"], () => {
      setText(find(root, "replace-text", HTMLElement), fill(text.replace.text, { title: model.song?.title ?? "" }));
      dialogs.refresh(model.view.dialog);
    });
    frame.on(["rom", "song", "view", "transport", "export", "songs", "kept"], () => controls.refresh());
    frame.on(["view"], () => menus.refresh());
    this.stage.watch(frame, this.context, run);
  }

  private changed(): void {
    clearTimeout(this.budgetTimer);
    this.budgetTimer = setTimeout(() => this.model.refreshBudget(), BUDGET_DELAY_MS);
  }

  private advanceExport(): void {
    const end = performance.now() + EXPORT_TURN_MS;
    do this.model.refreshExport();
    while (this.model.exported.state === "running" && performance.now() < end);
    this.exporting = this.model.exported.state === "running";
    if (this.exporting) this.turns.port2.postMessage(null);
  }

  private follow(): void {
    this.turns.port1.addEventListener("message", () => this.advanceExport());
    this.turns.port1.start();
    this.session.on("export.changed", () => {
      if (this.exporting || this.model.exported.state !== "running") return;
      this.exporting = true;
      this.turns.port2.postMessage(null);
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
