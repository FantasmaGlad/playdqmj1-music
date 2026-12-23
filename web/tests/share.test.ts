import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { drawCard } from "../../scripts/share/card.ts";
import { readPng, samePixels } from "../../scripts/share/png.ts";
import { CARDS } from "../music/share.ts";
import { MUSIC } from "../music/site.ts";
import { LANGUAGES } from "../shared/languages.ts";
import { renderPage } from "../shared/page.ts";

const MOST_BYTES = 300 * 1024;
const image = (code: string): Buffer => readFileSync(join(MUSIC.folder, `public/share/${code}.png`));

test("a shared link shows the image of its language, with its size and its text", () => {
  for (const language of LANGUAGES) {
    const { code } = language;
    const html = renderPage(MUSIC, language, []);
    const { width, height } = readPng(image(code));
    for (const [name, content] of [
      ["og:image", `https://${MUSIC.host}/share/${code}.png`],
      ["og:image:type", "image/png"],
      ["og:image:width", String(width)],
      ["og:image:height", String(height)],
      ["og:image:alt", [MUSIC.name, ...MUSIC.texts[code].share].join(" | ")],
    ]) assert.equal(html.split(`<meta property="${name}" content="${content}">`).length, 2, `${code}: ${name}`);
    assert.equal(html.split('<meta name="twitter:card" content="summary_large_image">').length, 2);
  }
});

test("each image is the one that the script draws, and stays light", () => {
  for (const [code, card] of Object.entries(CARDS)) {
    assert.ok(image(code).length <= MOST_BYTES, `${code}: ${image(code).length} bytes`);
    assert.ok(samePixels(readPng(image(code)), drawCard(card)), `${code}: run "pnpm run share"`);
  }
});
