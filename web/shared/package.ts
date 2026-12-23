import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PackagedFile } from "./archive.ts";
import { tarball } from "./archive.ts";
import { billOfMaterials } from "./materials.ts";
import type { Origin } from "./origin.ts";
import { pinnedRevisions, uncommittedFiles } from "./origin.ts";

type Manifest = { name: string; version: string; config: { node_version: string } };

const ROOT = join(import.meta.dirname, "../..");
const CHECKSUMS = "SHA256SUMS";

const git = (...args: string[]): string => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8" }).trimEnd();
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");
const json = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

function requireReproducibleInputs(pinnedNode: string): void {
  const { node } = process.versions;
  if (node !== pinnedNode) throw new Error(`Node.js ${node} is not the pinned ${pinnedNode}`);
  const files = uncommittedFiles(ROOT);
  if (files.length > 0) throw new Error(`the package must come from a commit, these files do not:\n${files.join("\n")}`);
}

function build(output: string): void {
  execFileSync(join(ROOT, "scripts/build-wasm.sh"), { stdio: "inherit" });
  execFileSync(process.execPath, [join(import.meta.dirname, "build.ts"), output], { stdio: "inherit" });
}

export function packagedFiles(site: string, license: Buffer, origin: Origin): PackagedFile[] {
  const pages = readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => ({ name: `site/${relative(site, path)}`, data: readFileSync(path) }));
  const files = [...pages, { name: "LICENSE", data: license }, { name: "version.json", data: json(origin) }];
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  const sums = files.map(({ name, data }) => `${sha256(data)}  ${name}\n`).join("");
  return [{ name: CHECKSUMS, data: Buffer.from(sums) }, ...files];
}

function writePackage(output: string): void {
  const { name, version, config } = JSON.parse(read("package.json")) as Manifest;
  requireReproducibleInputs(config.node_version);
  build(output);
  const origin = { version, commit: git("rev-parse", "HEAD"), ...pinnedRevisions(read("Cargo.lock")), node: config.node_version };
  const date = Number(git("log", "-1", "--format=%ct"));
  const files = packagedFiles(join(output, "music"), readFileSync(join(ROOT, "LICENSE")), origin);
  const archive = tarball(files, date);
  const materials = billOfMaterials(name, origin, date, read("web/music/engine/crates.tsv"));
  const release = join(output, "release");
  rmSync(release, { recursive: true, force: true });
  mkdirSync(release);
  writeFileSync(join(release, `${name}-${version}.tar.zst`), archive);
  writeFileSync(join(release, `${name}-${version}.cdx.json`), json(materials));
  console.log(`${name}-${version}.tar.zst holds ${files.length} files in ${archive.length} bytes, SHA-256 ${sha256(archive)}`);
}

if (import.meta.main) writePackage(join(ROOT, "dist"));
