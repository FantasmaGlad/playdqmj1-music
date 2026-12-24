import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { LANGUAGES } from "../shared/languages.ts";
import { renderDocument, renderMissing, renderPage } from "../shared/page.ts";

const EVERY = [
  ...LANGUAGES.map((language) => renderPage(MUSIC, language, [])),
  ...MUSIC.documents.pages.map((page) => renderDocument(MUSIC, page, [])),
  renderMissing(MUSIC, []),
];

const read = (path: string): Buffer => readFileSync(new URL(`../../${path}`, import.meta.url));
const LINKS = ['<link rel="icon" href="/favicon.ico" sizes="32x32 96x96">', '<link rel="icon" href="/icon.png" type="image/png" sizes="192x192">'];
const SAME_ON_EACH_SITE = {
  "favicon.ico": "08ba0d228c104ddd0c2ee66cd83df842504307fbb1a7e96cebefc1a3fd7aad63",
  "icon.png": "6e082c4e39afd78493dad3c5ac9b51d33ab10fdbf227401ad1fcf437458fe71b",
};
const sizeOf = (png: Buffer): [number, number] => {
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};

test("every page, the one of an absent address included, names the two icons", () => {
  assert.ok(EVERY.length > 1);
  for (const html of EVERY) assert.deepEqual(html.match(/<link rel="[^"]*icon[^"]*"[^>]*>/g), LINKS);
});

test("the icons hold the sizes that a page announces, and are the same on each site", () => {
  const icon = read("web/music/public/favicon.ico");
  assert.deepEqual([icon.readUInt16LE(0), icon.readUInt16LE(2), icon.readUInt16LE(4)], [0, 1, 2]);
  const sizes = [0, 1].map((rank) => {
    const [bytes, place] = [icon.readUInt32LE(14 + rank * 16), icon.readUInt32LE(18 + rank * 16)];
    return sizeOf(icon.subarray(place, place + bytes));
  });
  assert.deepEqual(sizes, [[32, 32], [96, 96]]);
  assert.deepEqual(sizeOf(read("web/music/public/icon.png")), [192, 192]);
  for (const [name, digest] of Object.entries(SAME_ON_EACH_SITE)) {
    assert.equal(createHash("sha256").update(read(`web/music/public/${name}`)).digest("hex"), digest, name);
  }
});

test("each README leaves the icon of the game out of the license, under the name of its owners", () => {
  for (const [path, part] of [["README.md", "nor the icon of the game,"], ["docs/README.fr.md", "ni l'icône du jeu,"], ["docs/README.ja.md", "ゲームのアイコン、"]] as const) {
    const text = read(path).toString("utf8");
    assert.doesNotMatch(text, /byte of the ROM|octet de la ROM|ROM のデータ/, path);
    const license = text.split("\n").find((line) => line.startsWith("MIT")) ?? "";
    assert.ok(license.includes(part) && license.includes("SQUARE ENIX"), path);
  }
});
