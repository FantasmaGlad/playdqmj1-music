import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { robots, sitemap } from "../shared/crawlers.ts";
import { testedSite } from "../music/tests/site.ts";
import { writeSite } from "../shared/output.ts";

const work = mkdtempSync(join(tmpdir(), "studio-site-"));
const { site: tested, remove } = testedSite();
after(() => {
  rmSync(work, { recursive: true, force: true });
  remove();
});

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length))
    .map((name) => name.replace(/-[A-Z0-9]{8}\./, "-HASH."))
    .sort();

function invented(name: string, files: Record<string, string>, entries: readonly string[]) {
  const folder = join(work, name);
  mkdirSync(join(folder, "public"), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return { ...MUSIC, folder, entries, workers: {}, modules: {}, documents: { styles: [], pages: [] } };
}

test("the published folder holds the site and nothing else", async () => {
  const output = join(work, "music");
  mkdirSync(output);
  writeFileSync(join(output, "old.html"), "");
  await writeSite(tested, output);
  const pages = ["/.well-known/api-catalog", "/404.html", "/api/index.html", "/cli/index.html", "/fr/index.html", "/index.html", "/ja/index.html", "/openrpc.json", "/schema/music-v2.json"];
  const built = [...MUSIC.entries, ...MUSIC.documents.styles, ...Object.values(MUSIC.workers ?? {}), "module.wasm"];
  const assets = built.map((entry) => `/assets/${entry.replace(/^.*\//, "").replace(/\.ts$/, ".js").replace(".", "-HASH.")}`);
  const unchanged = filesIn(join(MUSIC.folder, "public"));
  assert.deepEqual(filesIn(output), [...pages, ...assets, ...unchanged, "/CNAME", "/robots.txt", "/sitemap.xml"].sort());
  assert.equal(readFileSync(join(output, "CNAME"), "utf8"), "music.dqmj1.wiki\n");
  assert.equal(readFileSync(join(output, "robots.txt"), "utf8"), robots(MUSIC));
  assert.equal(readFileSync(join(output, "sitemap.xml"), "utf8"), sitemap(MUSIC));
});

test("a script and a module of WebAssembly are published under the hash of their content", async () => {
  const files = { "main.ts": 'import url from "./engine.wasm";\nconst address: string = url;\nconsole.log(address);\n', "engine.wasm": "one" };
  const read = async (text: string): Promise<[string, string]> => {
    const output = join(work, `out-${text}`);
    await writeSite(invented(`site-${text}`, { ...files, "engine.wasm": text }, ["main.ts"]), output);
    const page = readFileSync(join(output, "index.html"), "utf8");
    const url = /<script type="module" src="(\/assets\/main-[A-Z0-9]{8}\.js)">/.exec(page)?.[1] ?? "";
    const engine = /\/assets\/engine-[A-Z0-9]{8}\.wasm/.exec(readFileSync(join(output, url), "utf8"))?.[0] ?? "";
    assert.equal(readFileSync(join(output, engine), "utf8"), text);
    return [url, engine];
  };
  const [first, second] = [await read("one"), await read("two")];
  assert.notEqual(first[0], second[0]);
  assert.notEqual(first[1], second[1]);
});

test("a page knows the address of its workers, and a module comes from the folder that the site names", async () => {
  const files = { "main.ts": 'import { name } from "engine";\ndeclare const WORKER: string;\nconsole.log(WORKER, name);\n', "worker.ts": "postMessage(1);\n", "built/engine.ts": 'export const name = "built";\n' };
  const site = { ...invented("workers", files, ["main.ts"]), workers: { WORKER: "worker.ts" }, modules: { engine: "built/engine.ts" } };
  const output = join(work, "out-workers");
  await writeSite(site, output);
  const page = readFileSync(join(output, "index.html"), "utf8");
  assert.doesNotMatch(page, /worker-/);
  const main = readFileSync(join(output, /\/assets\/main-\w+\.js/.exec(page)?.[0] ?? ""), "utf8");
  assert.match(main, /"built"/);
  assert.match(readFileSync(join(output, /\/assets\/worker-\w+\.js/.exec(main)?.[0] ?? ""), "utf8"), /postMessage\(1\)/);
});

test("a package is not published without its license", async () => {
  const files = { "main.ts": 'import "packaged";\n', "node_modules/packaged/index.js": "console.log(1);\n" };
  await assert.rejects(writeSite(invented("packaged", files, ["main.ts"]), join(work, "refused")), /without its license/);
});
