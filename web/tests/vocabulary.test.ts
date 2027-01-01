import assert from "node:assert/strict";
import { test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { LANGUAGES } from "../shared/languages.ts";
import { renderDocument, renderMissing, renderPage } from "../shared/page.ts";
import { CUT_TITLE, plannedIn, refusedIn } from "./vocabulary.ts";

const EVERY = [
  ...LANGUAGES.map((language) => renderPage(MUSIC, language, [])),
  ...MUSIC.documents.pages.map((page) => renderDocument(MUSIC, page, [])),
  renderMissing(MUSIC, []),
];
const OFFERED = EVERY.filter((html) => !html.includes('content="noindex"'));
const shownBySearch = (html: string): string[] =>
  [...html.matchAll(/<title>([^<]+)<\/title>|<meta [^>]*content="([^"]+)"|<script type="application\/ld\+json">([^<]+)</g)].map(([, title, meta, facts]) => title ?? meta ?? facts ?? "");

test("no text for the search engines makes a promise or borrows the words of another trade", () => {
  assert.ok(OFFERED.length > 0);
  for (const html of OFFERED) {
    const texts = shownBySearch(html);
    assert.ok(texts.length > 8);
    for (const text of texts) assert.deepEqual(refusedIn(text), [], text);
    const title = /<title>([^<]+)</.exec(html)?.[1] ?? "";
    assert.equal(plannedIn(title), undefined, title);
  }
});

test("no page cuts the name of the game", () => {
  assert.ok(EVERY.length > 0);
  for (const html of EVERY) assert.doesNotMatch(html, CUT_TITLE);
});

test("the refused words are seen in each language, and the right ones pass", () => {
  for (const text of [
    "Dragon Quest ROM download", "Download the Dragon Quest Monsters Joker ROM", "A free ROM", "Télécharger la ROM", "ROM gratuite", "ROM の無料ダウンロード", "A DS emulator", "Un émulateur",
    "エミュレータ", "The official site", "Le site officiel", "公式サイト", "A remake", "リメイク版", "The best viewer", "Le meilleur projet", "最高のビューア",
    ["Dragon Quest Monsters", "Joker"].join(": "), ["Dragon Quest Monsters", "Joker"].join("<br>"),
  ]) assert.notDeepEqual(refusedIn(text), [], text);
  for (const text of ["Unofficial fan project", "Projet de fans non officiel", "ファンによる非公式のプロジェクトです", "Open your own ROM", "Install the viewer"]) assert.deepEqual(refusedIn(text), [], text);
  for (const title of ["Online battles", "Combats en ligne", "オンライン対戦", "Replays"]) assert.notEqual(plannedIn(title), undefined, title);
});
