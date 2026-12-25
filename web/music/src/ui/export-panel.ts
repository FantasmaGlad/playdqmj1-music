import { isLooped } from "../actions.ts";
import type { Text } from "../../locales/text.ts";
import { fill } from "../../locales/text.ts";
import { sizeText } from "../../locales/options.ts";
import type { ExportEstimate } from "../engine/contract.ts";
import { RequestError } from "../engine/contract.ts";
import { ruleOf } from "../exports.ts";
import { errorText, exportFailure } from "../failure.ts";
import type { Model } from "../view/model.ts";
import { timeText } from "../view/time.ts";
import { find, setText } from "./dom.ts";

export class ExportPanel {
  private readonly model: Model;
  private readonly text: Text;
  private readonly blocks: readonly HTMLElement[];
  private readonly progress: HTMLProgressElement;
  private readonly outputs: Record<"estimate" | "warning" | "state" | "percent", HTMLElement>;

  constructor(root: HTMLElement, model: Model, text: Text) {
    this.model = model;
    this.text = text;
    const output = (id: string): HTMLElement => find(root, id, HTMLElement);
    this.blocks = [...output("export-dialog").querySelectorAll<HTMLElement>("[data-family], [data-format]")];
    this.progress = find(root, "export-progress", HTMLProgressElement);
    this.outputs = { estimate: output("export-estimate"), warning: output("export-warning"), state: output("export-state"), percent: output("export-percent") };
  }

  refresh(): void {
    const { estimate, exportFormat: { family, format } } = this.model;
    for (const block of this.blocks) block.hidden = block.dataset["family"] !== family && block.dataset["format"] !== format;
    const known = estimate instanceof RequestError ? null : estimate;
    setText(this.outputs.estimate, estimate instanceof RequestError ? errorText(this.text, estimate) : known ? this.estimateText(known) : "");
    this.warn(known ? this.warnings(known) : []);
  }

  refreshState(): void {
    const { state, progress, bytes, name = "", reason } = this.model.exported;
    const { export: text } = this.text;
    const isRunning = state === "running";
    this.progress.hidden = !isRunning;
    this.progress.value = progress;
    const messages = {
      idle: "",
      running: text.running,
      done: fill(text.done, { name, size: sizeText(this.text, bytes) }),
      failed: exportFailure(this.text, reason),
    };
    setText(this.outputs.state, messages[state]);
    setText(this.outputs.percent, isRunning ? fill(text.percent, { percent: Math.floor(progress * 100) }) : "");
  }

  private warnings({ losses, truncated }: ExportEstimate): readonly string[] {
    const { export: text } = this.text;
    const lost = losses.map(({ cause, count }) => fill(text.losses[cause], { count }));
    return [...(lost.length > 0 ? [text.lossy, ...lost] : []), ...(truncated ? [text.truncated] : [])];
  }

  private warn(warnings: readonly string[]): void {
    const { warning } = this.outputs;
    warning.hidden = warnings.length === 0;
    if (warnings.join() === [...warning.children].map(({ textContent }) => textContent).join()) return;
    warning.replaceChildren(...warnings.map((each) => {
      const line = document.createElement("p");
      line.textContent = each;
      return line;
    }));
  }

  private estimateText({ approximate, bytes, exact, seconds }: ExportEstimate): string {
    const { export: { about, about_most, estimate, most, turn } } = this.text;
    const isOneTurn = ruleOf(this.model.exportFormat, "loops") === undefined && isLooped(this.model);
    const length = approximate ? (exact ? about : about_most) : exact ? estimate : most;
    return fill(isOneTurn ? turn : length, { size: sizeText(this.text, bytes), time: timeText(seconds) });
  }
}
