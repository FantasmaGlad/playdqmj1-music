export function find<Kind extends HTMLElement>(root: ParentNode, id: string, kind: new () => Kind): Kind {
  const element = root.querySelector(`#${id}`);
  if (!(element instanceof kind)) throw new Error(`the page has no #${id}`);
  return element;
}

export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

export function copyRow(template: HTMLTemplateElement, target: number): HTMLElement {
  const row = template.content.firstElementChild?.cloneNode(true);
  if (!(row instanceof HTMLElement)) throw new Error(`#${template.id} is empty`);
  row.dataset["target"] = String(target);
  return row;
}

export function part<Kind extends Element>(row: ParentNode, selector: string): Kind {
  const element = row.querySelector<Kind>(selector);
  if (!element) throw new Error(`a row has no ${selector}`);
  return element;
}

export function optionOf(value: string, label: string): HTMLOptionElement {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}
