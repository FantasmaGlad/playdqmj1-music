import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "./bundle.ts";
import { robots, sitemap } from "./crawlers.ts";
import { LANGUAGES, pathOf } from "./languages.ts";
import { renderMissing, renderPage } from "./page.ts";
import type { Site } from "./site.ts";

export async function writeSite(site: Site, output: string): Promise<void> {
  rmSync(output, { recursive: true, force: true });
  cpSync(join(site.folder, "public"), output, { recursive: true });
  const assets = await bundle(site.folder, site.entries, output, site);
  for (const language of LANGUAGES) {
    const folder = join(output, pathOf(language));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "index.html"), renderPage(site, language, assets));
  }
  const styles = assets.filter((url) => url.endsWith(".css"));
  writeFileSync(join(output, "404.html"), renderMissing(site, styles));
  writeFileSync(join(output, "CNAME"), `${site.host}\n`);
  writeFileSync(join(output, "robots.txt"), robots(site));
  writeFileSync(join(output, "sitemap.xml"), sitemap(site));
}
