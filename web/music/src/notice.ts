import type { Text } from "../locales/text.ts";
import { find, setText } from "./ui/dom.ts";
import type { Dialog } from "./view/view.ts";
import { DIALOGS } from "./view/view.ts";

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
