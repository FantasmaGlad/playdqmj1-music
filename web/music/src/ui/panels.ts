import type { Text } from "../../locales/text.ts";
import { fill, trackTitle } from "../../locales/text.ts";
import type { Voice } from "../engine/contract.ts";
import { VOICES } from "../engine/contract.ts";
import type { Model } from "../view/model.ts";
import { keyName, positionText, timeText } from "../view/time.ts";
import type { Dialog } from "../view/view.ts";
import { DIALOGS } from "../view/view.ts";
import { find, setText } from "./dom.ts";

export class PlayerPanel {
  private readonly model: Model;
  private readonly text: Text;
  private readonly outputs: Record<"time" | "count", HTMLElement>;
  private readonly voices: readonly HTMLElement[];

  constructor(root: HTMLElement, model: Model, text: Text) {
    this.model = model;
    this.text = text;
    const output = (id: string): HTMLElement => find(root, id, HTMLElement);
    this.outputs = { time: output("time"), count: output("voices-count") };
    this.voices = [...root.querySelectorAll<HTMLElement>("#voices > li")];
  }

  refresh(): void {
    const { budget, transport, song } = this.model;
    if (!transport) return;
    setText(this.outputs.time, timeText(transport.seconds));
    const sounding = transport.voices.filter(({ level }) => level > 0);
    setText(this.outputs.count, fill(this.text.voices, { count: sounding.length, limit: budget?.voices_limit ?? VOICES }));
    const heard = new Map(sounding.map((voice) => [voice.channel, voice]));
    const indexes = new Map(song?.tracks.map(({ id }, index) => [id, index + 1]) ?? []);
    this.voices.forEach((bar, channel) => this.showVoice(bar, heard.get(channel), indexes));
  }

  private showVoice(bar: HTMLElement, voice: Voice | undefined, indexes: ReadonlyMap<number, number>): void {
    const track = voice?.track === null || voice?.track === undefined ? undefined : indexes.get(voice.track);
    bar.style.setProperty("--level", String(Math.min(1, voice?.level ?? 0)));
    bar.style.setProperty("--track", track === undefined ? "var(--muted)" : `var(--track-${track})`);
    bar.title = voice?.key === null || voice?.key === undefined ? "" : keyName(voice.key, this.text.notes);
  }
}

export class SongPanels {
  private readonly model: Model;
  private readonly text: Text;
  private readonly number: Intl.NumberFormat;
  private readonly output: (id: string) => HTMLElement;
  private readonly progress: HTMLProgressElement;

  constructor(root: HTMLElement, model: Model, text: Text, language: string) {
    this.model = model;
    this.text = text;
    this.number = new Intl.NumberFormat(language);
    this.output = (id) => find(root, id, HTMLElement);
    this.progress = find(root, "export-progress", HTMLProgressElement);
  }

  refreshBudget(): void {
    const { budget } = this.model;
    if (!budget) return;
    const { budget: text } = this.text;
    setText(this.output("budget-voices"), fill(text.voices, { peak: budget.voices_peak, limit: budget.voices_limit }));
    const lost = budget.lost.length;
    const { opening, losesMore } = this.model;
    const known = { new: text.lost_new, game: text.lost_game, file: text.lost_file }[opening.from];
    const added = fill(text.lost_new, { lost: this.number.format(lost - opening.lost) });
    const fits = budget.halted ? "" : text.fits;
    setText(this.output("budget-halted"), budget.halted ? text.halted : "");
    setText(this.output("budget-lost"), lost === 0 ? fits : losesMore ? added : fill(known, { lost: this.number.format(lost) }));
    this.output("budget-lost").classList.toggle("alert", losesMore);
    setText(this.output("budget-size"), fill(text.size, { bytes: this.number.format(budget.bytecode_bytes) }));
    setText(this.output("budget-truncated"), budget.truncated ? text.truncated : "");
  }

  refreshExport(): void {
    const { state, progress, bytes, reason = "" } = this.model.exported;
    const { export: text } = this.text;
    this.progress.value = state === "done" ? 1 : progress;
    const messages = {
      idle: "",
      running: text.running,
      done: fill(text.done, { bytes: this.number.format(bytes) }),
      failed: fill(text.failed, { cause: Object.hasOwn(this.text.errors, reason) ? this.text.errors[reason as keyof Text["errors"]] : reason }),
    };
    setText(this.output("export-state"), messages[state]);
    setText(this.output("export-percent"), state === "running" ? fill(text.percent, { percent: Math.floor(progress * 100) }) : "");
  }

  refreshRom(reading: boolean): void {
    const { loaded, region, songs } = this.model.rom;
    const message = loaded ? fill(this.text.rom.loaded, { region: region?.toUpperCase() ?? "", songs }) : this.text.rom.none;
    setText(this.output("rom"), reading ? this.text.rom.reading : message);
  }

  refreshCursor(): void {
    const { track, view } = this.model;
    const { cursor } = this.text;
    const { cursor_at: at, cursor_key: key } = view;
    setText(this.output("editor-track"), track ? trackTitle(this.text, track.name) : "");
    if (view.selection.length > 1) {
      setText(this.output("cursor"), fill(cursor.selected, { count: view.selection.length }));
      return;
    }
    const [bar = "", beat = ""] = positionText(at, view.beats).split(".");
    const here = track !== null && this.model.notesOf(track.id).some((note) => note.key === key && note.at <= at && at < note.at + note.length);
    setText(this.output("cursor"), fill(here ? cursor.note : cursor.empty, { key: keyName(key, this.text.notes), bar, beat }));
  }
}

export class KeptPanel {
  private readonly model: Model;
  private readonly text: Text;
  private readonly message: HTMLElement;
  private readonly later: HTMLElement;
  private readonly question: HTMLElement;
  private readonly answers: Readonly<Record<"failure" | "song", readonly HTMLElement[]>>;

  constructor(root: HTMLElement, model: Model, text: Text) {
    this.model = model;
    this.text = text;
    this.message = find(root, "kept-text", HTMLElement);
    this.later = find(root, "close-kept", HTMLElement);
    this.question = find(root, "delete-text", HTMLElement);
    const buttons = (...ids: string[]): HTMLElement[] => ids.map((id) => find(root, id, HTMLElement));
    this.answers = { failure: buttons("kept-save-project"), song: buttons("open-kept", "save-kept", "delete-kept") };
  }

  refresh(): void {
    const { deleting, keeping: { failure, songs: [first] }, view } = this.model;
    const { kept, remove, song } = this.text;
    const offer = first ? fill(kept[first.state], { title: first.title || song.untitled }) : "";
    const message = view.kept ? (failure === null ? offer : fill(kept.failed, { cause: failure })) : "";
    setText(this.message, message);
    this.later.hidden = message === "";
    for (const button of this.answers.failure) button.hidden = message === "" || failure === null;
    for (const button of this.answers.song) button.hidden = message === "" || failure !== null;
    setText(this.question, fill(remove.text, { title: deleting?.title || song.untitled }));
  }
}

export class Dialogs {
  private readonly dialogs: ReadonlyMap<Dialog, HTMLDialogElement>;

  constructor(root: HTMLElement, closed: () => void) {
    const names = DIALOGS.filter((name) => name !== "none");
    this.dialogs = new Map(names.map((name) => [name, find(root, `${name}-dialog`, HTMLDialogElement)]));
    for (const dialog of this.dialogs.values()) {
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        closed();
      });
    }
  }

  refresh(shown: Dialog): void {
    for (const [name, dialog] of this.dialogs) {
      if (name === shown && !dialog.open) dialog.showModal();
      else if (name !== shown && dialog.open) dialog.close();
    }
  }
}
