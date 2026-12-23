import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { LANGUAGES, pathOf } from "../shared/languages.ts";
import { COPY, SOURCE } from "../shared/links.ts";
import { renderMissing, renderPage } from "../shared/page.ts";
import { urlOf } from "../shared/site.ts";

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");
const ASSETS = ["/assets/style-A.css", "/assets/main-B.js"];
const SITES = [MUSIC];
const PAGES = SITES.flatMap((site) => LANGUAGES.map((language) => ({ site, language, html: renderPage(site, language, ASSETS) })));
const EVERY = [...PAGES.map(({ html }) => html), ...SITES.map((site) => renderMissing(site, ASSETS.slice(0, 1)))];

test("no page may be indexed", () => {
  for (const html of EVERY) assert.equal(html.match(/<meta name="robots" content="noindex">/g)?.length, 1);
});

test("a page has its own address in each language and names the others", () => {
  for (const { site, language, html } of PAGES) {
    assert.ok(html.startsWith(`<!doctype html>\n<html lang="${language.code}">\n`));
    assert.ok(html.includes(`<link rel="canonical" href="${urlOf(site, language)}">`));
    for (const other of LANGUAGES) {
      assert.ok(html.includes(`<link rel="alternate" hreflang="${other.code}" href="${urlOf(site, other)}">`));
      assert.ok(html.includes(`<a href="${pathOf(other)}" lang="${other.code}" hreflang="${other.code}"`));
    }
    assert.deepEqual([...html.matchAll(/<a [^>]*lang="(\w+)"[^>]* aria-current="page"/g)].map(([, code]) => code), [language.code]);
    assert.ok(html.includes(`hreflang="x-default" href="https://${site.host}/"`));
    assert.equal(html.match(/<h1>/g)?.length, 1);
  }
});

test("a title and a description have the length that a search engine shows", () => {
  for (const site of SITES) {
    for (const { code } of LANGUAGES) {
      const { title, description } = site.texts[code];
      assert.ok(title.length <= 60, `${code}: ${title.length}`);
      assert.ok(description.length >= 50 && description.length <= 160, `${code}: ${description.length}`);
    }
  }
});

test("a page says whom the rights belong to and where to report a flaw", () => {
  for (const { language, html } of PAGES) {
    for (const holder of ["ARMOR PROJECT", "BIRD STUDIO", "SQUARE ENIX", "SUGIYAMA KOBO"]) assert.ok(html.includes(holder));
    assert.ok(html.includes(`href="https://security.dqmj1.wiki${pathOf(language)}"`));
    assert.ok(html.includes(`<a href="${SOURCE}">${language.footer.source}</a>`));
    assert.ok(html.includes(`<a href="${COPY}">${language.footer.copy}</a>`));
  }
  assert.equal(SOURCE, /^repository = "([^"]+)"$/m.exec(read("Cargo.toml"))?.[1]);
  assert.ok(read("README.md").includes(`"${COPY}"`));
});

test("a page holds no inline script or style, which its policy refuses", () => {
  for (const html of EVERY) {
    assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<script(?! type="module" src="\/assets\/)/);
    assert.doesNotMatch(html, /(?:src|<link rel="stylesheet" href)="(?!\/assets\/)/);
  }
});

test("the text of a site cannot open a tag", () => {
  const [language] = LANGUAGES;
  assert.ok(language);
  const text = { title: 'A "title" <b>', description: "A & B" };
  const html = renderPage({ ...MUSIC, texts: { ...MUSIC.texts, [language.code]: text } }, language, []);
  assert.ok(html.includes("<title>A &quot;title&quot; &lt;b&gt;</title>"));
  assert.ok(html.includes('content="A &amp; B"'));
});
