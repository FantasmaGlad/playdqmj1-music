import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { zstdDecompressSync } from "node:zlib";
import type { PackagedFile } from "../shared/archive.ts";
import { tarball } from "../shared/archive.ts";
import { billOfMaterials } from "../shared/materials.ts";
import { pinnedRevisions, uncommittedFiles } from "../shared/origin.ts";
import { packagedFiles } from "../shared/package.ts";

const DATE = 1_700_000_000;
const ORIGIN = { version: "1.2.3", commit: "a".repeat(40), core: "b".repeat(40), client: "c".repeat(40), node: "24.0.0" };
const FILES: PackagedFile[] = [
  { name: "LICENSE", data: Buffer.from("license") },
  { name: "site/assets/module.wasm", data: Buffer.alloc(1_000, 7) },
  { name: "site/robots.txt", data: Buffer.alloc(0) },
];

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");

function scratch(context: TestContext): string {
  const folder = mkdtempSync(join(tmpdir(), "studio-package-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test("the archive depends only on names, contents and the commit date", () => {
  const archive = tarball(FILES, DATE);
  assert.deepEqual(tarball(FILES.toReversed(), DATE), archive);
  assert.notDeepEqual(tarball(FILES, DATE + 1), archive);
});

test("tar extracts the archive with root ownership and fixed modes", (context) => {
  const file = join(scratch(context), "package.tar");
  writeFileSync(file, zstdDecompressSync(tarball(FILES, DATE)));
  const env = { ...process.env, LC_ALL: "C", TZ: "UTC" };
  const listing = execFileSync("tar", ["--numeric-owner", "--full-time", "-tvf", file], { encoding: "utf8", env });
  assert.deepEqual(listing.trim().split("\n").map((line) => line.replace(/\s+/g, " ")), [
    "-rw-r--r-- 0/0 7 2023-11-14 22:13:20 LICENSE",
    "drwxr-xr-x 0/0 0 2023-11-14 22:13:20 site/",
    "drwxr-xr-x 0/0 0 2023-11-14 22:13:20 site/assets/",
    "-rw-r--r-- 0/0 1000 2023-11-14 22:13:20 site/assets/module.wasm",
    "-rw-r--r-- 0/0 0 2023-11-14 22:13:20 site/robots.txt",
  ]);
  assert.deepEqual(execFileSync("tar", ["-xOf", file, "site/assets/module.wasm"]), FILES[1]?.data);
});

test("a name that does not fit the tar header is refused", () => {
  const named = (name: string) => () => tarball([{ name, data: Buffer.alloc(0) }], DATE);
  assert.throws(named("n".repeat(101)), /longer than 100 bytes/);
  assert.throws(named("\u00e9.txt"), /outside printable ASCII/);
  assert.throws(named("a b"), /outside printable ASCII/);
});

test("the package holds the site, its license, its origin and the checksum of each file", (context) => {
  const site = scratch(context);
  mkdirSync(join(site, "fr"));
  writeFileSync(join(site, "fr/index.html"), "page");
  writeFileSync(join(site, ".nojekyll"), "");
  const files = packagedFiles(site, Buffer.from("license"), ORIGIN);
  assert.deepEqual(files.map(({ name }) => name), ["SHA256SUMS", "LICENSE", "site/.nojekyll", "site/fr/index.html", "version.json"]);
  const folder = scratch(context);
  const archive = execFileSync("tar", ["--extract", "--directory", folder], { input: zstdDecompressSync(tarball(files, DATE)) });
  assert.equal(archive.length, 0);
  execFileSync("sha256sum", ["--check", "--strict", "--quiet", "SHA256SUMS"], { cwd: folder });
  assert.equal(readFileSync(join(folder, "SHA256SUMS"), "utf8").split("\n").length, files.length);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, "version.json"), "utf8")), ORIGIN);
});

test("the bill of materials names every crate, its license and the revisions", () => {
  const materials = billOfMaterials("playdqmj1-studio", ORIGIN, DATE, "playdqmj1-song\t0.1.0\tMIT\nserde\t1.0.0\tMIT/Apache-2.0\n");
  const { component, timestamp } = materials.metadata;
  assert.equal(timestamp, "2023-11-14T22:13:20.000Z");
  assert.equal(component.purl, `pkg:github/fantasmaglad/playdqmj1-studio@${ORIGIN.commit}`);
  assert.deepEqual(component.properties.map(({ value }) => value), [ORIGIN.core, ORIGIN.client]);
  assert.deepEqual(materials.components.map(({ purl, licenses }) => [purl, licenses[0]?.expression]), [
    [undefined, "MIT"],
    ["pkg:cargo/serde@1.0.0", "MIT OR Apache-2.0"],
  ]);
  assert.deepEqual(materials.dependencies[0]?.dependsOn, ["playdqmj1-song@0.1.0", "serde@1.0.0"]);
  for (const line of ["serde\t1.0.0\t\n", "serde 1.0.0 MIT\n", "serde\t1.0.0\tMIT\tmore\n", ""]) {
    assert.throws(() => billOfMaterials("playdqmj1-studio", ORIGIN, DATE, line), /is not a crate, a version and a license/);
  }
});

test("the revisions of the core and of the client are those that the lock file pins, one of each", () => {
  const source = (name: string, revision: string): string =>
    `source = "git+https://github.com/FantasmaGlad/playdqmj1-${name}?rev=${revision}#${revision}"\n`;
  const lock = source("core", ORIGIN.core) + source("client", ORIGIN.client);
  assert.deepEqual(pinnedRevisions(lock + source("core", ORIGIN.core)), { core: ORIGIN.core, client: ORIGIN.client });
  assert.throws(() => pinnedRevisions(lock + source("core", ORIGIN.commit)), /one revision of playdqmj1-core/);
  assert.throws(() => pinnedRevisions(source("core", ORIGIN.core)), /one revision of playdqmj1-client/);
  const manifest = read("Cargo.toml");
  for (const revision of Object.values(pinnedRevisions(read("Cargo.lock")))) assert.ok(manifest.includes(`rev = "${revision}"`));
});

test("files that no commit holds are listed, ignored ones only among the sources of the site", (context) => {
  const root = scratch(context);
  execFileSync("git", ["init", "--quiet", root]);
  writeFileSync(join(root, ".git/info/exclude"), "*.local\n/web/music/engine/\n/web/music/public/licenses/\n/dist/\n");
  for (const folder of ["dist", "web/music/engine", "web/music/public/licenses", "web/music/public"]) {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "notes.local"), "");
  }
  assert.deepEqual(uncommittedFiles(root), ["!! web/music/public/notes.local"]);
  writeFileSync(join(root, "\u00e9.txt"), "");
  assert.deepEqual(uncommittedFiles(root), ["?? \u00e9.txt", "!! web/music/public/notes.local"]);
});

test("the site and the crates declare the same version", () => {
  const { version } = JSON.parse(read("package.json")) as { version: string };
  assert.equal(/^\[workspace\.package\]\nversion = "([^"]+)"$/m.exec(read("Cargo.toml"))?.[1], version);
});
