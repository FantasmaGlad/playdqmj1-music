import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bundle } from "./bundle.ts";
import { robots, sitemap } from "./crawlers.ts";
import { LANGUAGES, pathOf } from "./languages.ts";
import { renderDocument, renderMissing, renderPage } from "./page.ts";
import type { Site } from "./site.ts";

function write(output: string, path: string, text: string): void {
  const file = join(output, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export async function writeSite(site: Site, output: string): Promise<void> {
  const { documents, entries, files, folder, host } = site;
  rmSync(output, { recursive: true, force: true });
  cpSync(join(folder, "public"), output, { recursive: true });
  const built = await bundle(folder, [...entries, ...documents.styles], output, site);
  const [assets, documentStyles] = [built.slice(0, entries.length), built.slice(entries.length)];
  for (const language of LANGUAGES) write(output, `${pathOf(language)}index.html`, renderPage(site, language, assets));
  for (const each of documents.pages) write(output, `${each.path}index.html`, renderDocument(site, each, documentStyles));
  for (const [path, text] of Object.entries(files)) write(output, path, text());
  write(output, "404.html", renderMissing(site, assets.filter((url) => url.endsWith(".css"))));
  write(output, "CNAME", `${host}\n`);
  write(output, "robots.txt", robots(site));
  write(output, "sitemap.xml", sitemap(site));
}
