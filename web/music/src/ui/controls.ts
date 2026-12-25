import type { Text } from "../../locales/text.ts";
import { fill } from "../../locales/text.ts";
import type { Action, ActionName, Context } from "../actions.ts";
import { ACTIONS } from "../actions.ts";
import { exportField } from "../export-fields.ts";
import type { Field, FieldName } from "../fields.ts";
import { FIELDS } from "../fields.ts";
import { part, setText } from "./dom.ts";
import type { Model } from "../view/model.ts";

type Run = (work: Promise<unknown>) => void;
const SAME_GESTURE_MS = 500;

type Control = HTMLInputElement | HTMLSelectElement;

const actionOf = (button: HTMLElement): Action => ACTIONS[button.dataset["action"] as ActionName];
const fieldOf = (control: HTMLElement): Field => {
  const name = control.dataset["field"] ?? "";
  return exportField(name) ?? FIELDS[name as FieldName];
};
export const targetOf = (element: Element): number => Number(element.closest<HTMLElement>("[data-target]")?.dataset["target"] ?? -1);

const isOf = (control: Control, type: "checkbox" | "radio"): control is HTMLInputElement => control instanceof HTMLInputElement && control.type === type;

function setAttribute(element: Element, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function refusalOf({ errors, limits, range }: Text, control: Control): string {
  const [low = "", high = "", step = ""] = ["min", "max", "step"].map((name) => control.getAttribute(name) ?? "");
  if (low === "" || high === "") return errors.out_of_range;
  return fill(step === "any" ? range : limits, { name: control.getAttribute("aria-label") ?? "", low, high, step });
}

export class Controls {
  private readonly root: HTMLElement;
  private readonly model: Model;
  private readonly text: Text;
  private edited: Control | null = null;
  private isGestureSpent = false;
  private lastTouch: { readonly at: number; readonly on: Element | null } | null = null;

  constructor(root: HTMLElement, context: Context, run: Run, refuse: (message: string) => void) {
    this.root = root;
    this.model = context.model;
    this.text = context.text;
    for (const type of ["pointerdown", "keydown", "keyup"]) {
      root.addEventListener(type, (event) => { this.isGestureSpent = event instanceof KeyboardEvent ? event.repeat : this.isTouchedAgain(event as PointerEvent); }, { capture: true });
    }
    root.addEventListener("click", ({ target, detail }) => {
      const isSpent = this.isGestureSpent || detail > 1;
      this.isGestureSpent = false;
      const button = target instanceof Element ? target.closest<HTMLElement>("button[data-action]") : null;
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = actionOf(button);
      if (!(isSpent && action.needsOwnGesture)) run(action.run(context, targetOf(button)));
    });
    const write = (control: Control): void => {
      const field = fieldOf(control);
      if (!control.checkValidity() || (control.type === "number" && control.value === "")) {
        this.isGestureSpent = true;
        refuse(refusalOf(this.text, control));
        this.show(control);
        return;
      }
      run(field.write(context, isOf(control, "checkbox") ? control.checked : control.value, targetOf(control)).finally(() => this.show(control)));
    };
    root.addEventListener("input", ({ target }) => {
      if (!this.isField(target)) return;
      this.edited = target;
      if (fieldOf(target).live) write(target);
    });
    root.addEventListener("change", ({ target }) => {
      if (!this.isField(target)) return;
      this.edited = null;
      if (!fieldOf(target).live) write(target);
    });
    root.addEventListener("focusout", ({ target }) => {
      if (target === this.edited) this.edited = null;
    });
  }

  get isEdited(): boolean {
    return this.edited !== null;
  }

  refresh(): void {
    for (const button of this.root.querySelectorAll<HTMLElement>("button[data-action]")) this.showButton(button);
    for (const control of this.root.querySelectorAll<Control>("[data-field]")) if (control !== this.edited) this.show(control);
  }

  private isTouchedAgain({ pointerType, target, timeStamp: at }: PointerEvent): boolean {
    const [before, on] = [this.lastTouch, target instanceof Element ? target.closest("button") : null];
    this.lastTouch = pointerType === "touch" ? { at, on } : null;
    return before !== null && this.lastTouch !== null && on !== null && on === before.on && at - before.at < SAME_GESTURE_MS;
  }

  private isField(target: EventTarget | null): target is Control {
    return (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && target.dataset["field"] !== undefined;
  }

  private showButton(button: HTMLElement): void {
    const { checked, enabled, expanded, label, pressed } = actionOf(button);
    const target = targetOf(button);
    if (enabled) setAttribute(button, "aria-disabled", String(!enabled(this.model, target)));
    if (checked) setAttribute(button, "aria-checked", String(checked(this.model, target)));
    if (label) setText(part(button, ".name"), this.text.actions[label(this.model)]);
    if (expanded) setAttribute(button, "aria-expanded", String(expanded(this.model, target)));
    if (pressed) setAttribute(button, "aria-pressed", String(pressed(this.model, target)));
  }

  private show(control: Control): void {
    const value = fieldOf(control).read(this.model, targetOf(control), this.text);
    if (isOf(control, "checkbox")) control.checked = value === true;
    else if (isOf(control, "radio")) control.checked = control.value === String(value);
    else if (control.value !== String(value)) control.value = String(value);
  }
}
