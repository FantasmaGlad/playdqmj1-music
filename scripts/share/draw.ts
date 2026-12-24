import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Card, drawCard } from "./card.ts";
import { writePng } from "./png.ts";

const [texts, output, ...others] = process.argv.slice(2);
if (texts === undefined || output === undefined || others.length > 0) {
  console.error("usage: node scripts/share/draw.ts <module that exports CARDS> <folder>");
  process.exit(2);
}

const { CARDS } = (await import(pathToFileURL(resolve(texts)).href)) as { CARDS: Readonly<Record<string, Card>> };
mkdirSync(output, { recursive: true });
for (const [language, card] of Object.entries(CARDS)) {
  const image = writePng(drawCard(card));
  writeFileSync(join(output, `${language}.png`), image);
  console.log(`${join(output, `${language}.png`)}: ${image.length} bytes`);
}
