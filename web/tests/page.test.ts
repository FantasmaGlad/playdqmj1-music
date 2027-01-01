import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { robots, siteName, sitemap } from "../shared/crawlers.ts";
import { escape } from "../shared/escape.ts";
import { LANGUAGES, pathOf } from "../shared/languages.ts";
import { CONTRIBUTING, COPY, GAME, PACKAGES, PROJECT, ROM_MAP, SECURITY, SOURCE } from "../shared/links.ts";
import { renderDocument, renderMissing, renderPage } from "../shared/page.ts";
import { urlOf } from "../shared/site.ts";

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");
const ASSETS = ["/assets/style-A.css", "/assets/main-B.js"];
const SITES = [MUSIC];
const PAGES = SITES.flatMap((site) => LANGUAGES.map((language) => ({ site, language, html: renderPage(site, language, ASSETS) })));
const DOCUMENTS = SITES.flatMap((site) => site.documents.pages.map((page) => ({ site, page, html: renderDocument(site, page, ["/assets/documents-C.css"]) })));
const EVERY = [...PAGES.map(({ html }) => html), ...DOCUMENTS.map(({ html }) => html), ...SITES.map((site) => renderMissing(site, ASSETS.slice(0, 1)))];

test("each page may be indexed, and the one of an absent address may not", () => {
  for (const { html } of PAGES) assert.doesNotMatch(html, /noindex/i);
  for (const site of SITES) assert.equal(renderMissing(site, []).match(/<meta name="robots" content="noindex">/g)?.length, 1);
});

test("the sitemap gives each address once, and robots.txt names it", () => {
  for (const site of SITES) {
    const listed = [...sitemap(site).matchAll(/<url><loc>([^<]+)<\/loc><\/url>/g)].map(([, url]) => url);
    assert.deepEqual(listed, [...LANGUAGES.map((language) => urlOf(site, language)), ...site.documents.pages.map(({ path }) => `https://${site.host}${path}`)]);
    assert.deepEqual(site.documents.pages.map(({ path }) => path), ["/api/", "/cli/"]);
    assert.equal(robots(site), `User-agent: *\nAllow: /\n\nSitemap: https://${site.host}/sitemap.xml\n`);
  }
});

test("a shared link shows the title and the description of its language", () => {
  for (const { site, language, html } of PAGES) {
    const facts = new Map([...html.matchAll(/<meta property="([^"]+)" content="([^"]*)">/g)].map(([, name, content]) => [name, content]));
    const { title, description } = site.texts[language.code];
    assert.equal(facts.get("og:title"), escape(title));
    assert.equal(facts.get("og:description"), escape(description));
    assert.equal(facts.get("og:url"), urlOf(site, language));
    assert.equal(facts.get("og:locale"), language.territory);
    const others = [...html.matchAll(/<meta property="og:locale:alternate" content="([^"]+)">/g)].map(([, territory]) => territory);
    assert.deepEqual(others, LANGUAGES.filter((other) => other !== language).map(({ territory }) => territory));
  }
});

test("a page gives the name of its site to the search engines", () => {
  for (const { site, html } of PAGES) {
    const [, json] = /<script type="application\/ld\+json">([^<]+)<\/script>/.exec(html) ?? [];
    assert.deepEqual(JSON.parse(json ?? ""), {
      "@context": "https://schema.org", "@type": "WebSite", name: site.name, alternateName: site.host, url: `https://${site.host}/`,
      author: { "@type": "Person", name: "FantasmaGlad", url: "https://github.com/FantasmaGlad" },
    });
    assert.ok(siteName({ ...site, name: "</script>" }).includes("\\u003c/script>"));
  }
});

test("one key, named after its content, proves the site to IndexNow", () => {
  for (const { folder } of SITES) {
    const keys = readdirSync(join(folder, "public")).filter((name) => /^[0-9a-f]+\.txt$/.test(name));
    assert.equal(keys.length, 1);
    const [key = ""] = keys;
    assert.match(key, /^[0-9a-f]{32}\.txt$/);
    assert.equal(`${readFileSync(join(folder, "public", key), "utf8")}.txt`, key);
  }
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
    assert.equal(html.match(/<h1[ >]/g)?.length, 1);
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

test("each language of a site has a title and a description of its own", () => {
  for (const { texts } of SITES) {
    for (const part of ["title", "description"] as const) assert.equal(new Set(LANGUAGES.map(({ code }) => texts[code][part])).size, LANGUAGES.length, part);
  }
});

test("a document is in English, has one address, and every page leads to it", () => {
  for (const { site, page, html } of DOCUMENTS) {
    const { title, description, path, labels } = page;
    assert.ok(html.startsWith('<!doctype html>\n<html lang="en">\n'));
    assert.ok(html.includes(`<title>${escape(title)}</title>`) && html.includes(`<link rel="canonical" href="https://${site.host}${path}">`));
    assert.doesNotMatch(html, /rel="alternate"|noindex|<script/);
    assert.ok(title.length <= 60 && description.length >= 50 && description.length <= 160, `${path}: ${title.length}, ${description.length}`);
    assert.equal(html.match(/<h1[ >]/g)?.length, 1);
    assert.deepEqual([...html.matchAll(/<a href="([^"]+)"[^>]* aria-current="page"/g)].map(([, href]) => href), [path]);
    for (const { language, html: from } of PAGES) assert.ok(from.includes(`<a href="${path}" hreflang="en">${labels[language.code]}</a>`), `${language.code}: ${path}`);
  }
});

test("a page and a document name the descriptions of the commands", () => {
  for (const html of [...PAGES, ...DOCUMENTS].map((each) => each.html)) {
    const links = [...html.matchAll(/<link rel="(service-[a-z]+|api-catalog)" type="([^"]+)" href="([^"]+)">/g)].map(([, ...parts]) => parts);
    assert.deepEqual(links, [["service-desc", "application/json", "/openrpc.json"], ["service-doc", "text/html", "/api/"], ["api-catalog", "application/linkset+json", "/.well-known/api-catalog"]]);
  }
});

test("a page says whom the rights belong to and where to report a flaw", () => {
  for (const { language, html } of PAGES) {
    for (const holder of ["ARMOR PROJECT", "BIRD STUDIO", "SQUARE ENIX", "SUGIYAMA KOBO"]) assert.ok(html.includes(holder));
    assert.ok(html.includes(`href="https://security.dqmj1.wiki${pathOf(language)}"`));
    assert.ok(html.includes(`<a href="${SOURCE}">${language.footer.project.source}</a>`));
    assert.ok(html.includes(`<a href="${COPY}">${language.footer.project.copy}</a>`));
  }
  for (const { language, html } of PAGES) {
    const foot = html.slice(html.indexOf("<footer>"));
    const { game, project, languages } = language.footer;
    const titles = [game.title, project.title, MUSIC.texts[language.code].tools.title, languages];
    assert.deepEqual([...foot.matchAll(/<h2>([^<]+)<\/h2>/g)].map(([, title]) => title), titles);
    const own = pathOf(language);
    const links = [...foot.matchAll(/<a href="(https:[^"]+)">([^<]+)<\/a>/g)].map(([, href, label]) => [href, label]);
    assert.deepEqual(links, [
      [`${GAME}${own}`, game.play],
      [`${GAME}${own}leaderboards`, game.leaderboards],
      [`${GAME}${own}replays`, game.replays],
      [`${GAME}${own}status`, game.status],
      [`${PROJECT}${own}project/`, project.about],
      [SOURCE, project.source],
      [COPY, project.copy],
      [`${ROM_MAP}${own}`, project.decompilation],
      [`${PACKAGES}${own}`, project.packages],
      [CONTRIBUTING, project.contribute],
      [`${SECURITY}${own}`, project.report],
    ]);
    assert.ok(foot.includes(`<a href="${own}" aria-current="page">`));
  }
  assert.equal(SOURCE, /^repository = "([^"]+)"$/m.exec(read("Cargo.toml"))?.[1]);
  assert.ok(read("README.md").includes(`"${COPY}"`));
});

test("the link to the client says in each language that it opens a viewer", () => {
  const labels = PAGES.map(({ language, html }) => new RegExp(`<a href="${GAME}${pathOf(language)}">([^<]+)</a>`).exec(html)?.[1]);
  assert.deepEqual(labels, ["Open the viewer", "Ouvrir la visionneuse", "ビューアを開く"]);
});

test("a page holds no inline script or style, which its policy refuses", () => {
  for (const html of EVERY) {
    assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<script(?! type="(?:module" src="\/assets\/|application\/ld\+json">\{))/);
    assert.doesNotMatch(html, /(?:src|<link rel="stylesheet" href)="(?!\/assets\/)/);
  }
});

test("the text of a site cannot open a tag", () => {
  const [language] = LANGUAGES;
  assert.ok(language);
  const text = { title: 'A "title" <b>', description: "A & B", share: ["C & D"], tools: { title: "C & D", home: "E & F" } };
  const html = renderPage({ ...MUSIC, texts: { ...MUSIC.texts, [language.code]: text } }, language, []);
  assert.ok(html.includes("<title>A &quot;title&quot; &lt;b&gt;</title>"));
  assert.ok(html.includes('content="A &amp; B"'));
  assert.ok(html.includes('content="PlayDQMJ1 Music | C &amp; D"'));
  assert.ok(html.includes("<h2>C &amp; D</h2>") && html.includes(">E &amp; F</a>"));
});
