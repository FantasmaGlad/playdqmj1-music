import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LANGUAGES } from "../../shared/languages.ts";
import { drawingOf, icon, ICON_FOLDER } from "../icons.ts";
import { TEXTS } from "../locales/index.ts";
import { MUSIC } from "../site.ts";

const PAGES = LANGUAGES.map((language) => MUSIC.content(language));
const CONTENT = readFileSync(join(MUSIC.folder, "content.ts"), "utf8");
const files = readdirSync(ICON_FOLDER);
const names = files.map((file) => file.replace(/\.svg$/, ""));

test("the icons are published with their license, that the help names", () => {
  const license = readFileSync(join(MUSIC.folder, "public/icons/LICENSE.txt"), "utf8");
  assert.match(license, /^MIT License\n\nCopyright \(c\) \d{4} Phosphor Icons\n/);
  for (const [index, { code }] of LANGUAGES.entries()) assert.ok(PAGES[index]?.includes(`<a href="/icons/LICENSE.txt">${TEXTS[code].icons}</a>`));
});

test("every icon of the page is one of the licensed files, and every file is used", () => {
  const drawings = new Set(names.map((name) => icon(name).replace(/^<svg[^>]*>/, "")));
  const used = new Set([...(PAGES[0] ?? "").matchAll(/<svg[^>]*>(.*?<\/svg>)/g)].map(([, drawing]) => drawing));
  assert.deepEqual([...used].sort(), [...drawings].sort());
  assert.ok(files.every((file) => file.endsWith(".svg") && CONTENT.includes(`"${file.replace(/\.svg$/, "")}"`)));
});

test("a drawing never speaks: the button that holds it has a name", () => {
  for (const page of PAGES) {
    for (const [drawing] of page.matchAll(/<svg[^>]*>/g)) assert.match(drawing, /aria-hidden="true" focusable="false"/);
    const buttons = [...page.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, inside = ""]) => inside);
    assert.ok(buttons.length > 60);
    const template = page.slice(page.indexOf("<template"));
    for (const inside of buttons.filter((each) => !template.includes(each))) assert.match(inside, /<span class="name">[^<]+<\/span>/);
    for (const [label] of page.matchAll(/<label class="drawn"[^>]*>/g)) assert.match(label, /data-tip="[^"]+"/);
  }
});

test("a file that is not one drawing in one color is refused", () => {
  const source = readFileSync(join(ICON_FOLDER, "plus.svg"), "utf8");
  const path = drawingOf("plus", source);
  assert.match(path, /^<path d="[^"]+"\/>$/);
  const refused = [
    source.replace(path, path + path), source.replace(path, ""), source.replace(path, `${path}<script>1</script>`), source.replace("currentColor", "#fff"),
    source.replace("<path ", '<path fill="#fff" '), source.replace("<path ", '<path onclick="1" '), source.replace("0 0 256 256", "0 0 32 32"), `<!-- -->${source}`,
  ];
  for (const [index, each] of refused.entries()) assert.throws(() => drawingOf("plus", each), /the icon plus is not one drawing in one color/, String(index));
});
