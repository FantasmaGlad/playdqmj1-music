import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { escape } from "./escape.ts";

type Crate = { name: string; version: string; license: string | null; source: string | null; manifest_path: string };

const ROOT_CRATES = ["-p", "playdqmj1-music-wasm", "-p", "playdqmj1-music-worklet"];
const TARGET = "wasm32-unknown-unknown";
const MAX_METADATA_BYTES = 64 * 1024 * 1024;
const LICENSE_FILE = /^(licen[sc]e|copying|copyright|notice|unlicense)/i;

const run = (root: string, command: string, args: readonly string[]): string =>
  execFileSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: MAX_METADATA_BYTES });

function linkedCrates(root: string): Crate[] {
  const tree = run(root, "cargo", [
    "tree", ...ROOT_CRATES, "--target", TARGET, "-e", "normal,no-proc-macro", "--prefix", "none", "--format", "{p}", "--locked",
  ]);
  const linked = new Set(tree.split("\n").filter(Boolean).map((line) => line.split(" ", 2).join(" ")));
  const metadata = run(root, "cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", TARGET]);
  const { packages } = JSON.parse(metadata) as { packages: Crate[] };
  const crates = packages.filter(({ name, version }) => linked.has(`${name} v${version}`));
  if (crates.length !== linked.size) throw new Error(`cargo metadata describes ${crates.length} of ${linked.size} linked crates`);
  return crates.sort((a, b) => (`${a.name} ${a.version}` < `${b.name} ${b.version}` ? -1 : 1));
}

const licenseFiles = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();

function licenseFolder({ manifest_path, source }: Crate): string {
  let folder = dirname(manifest_path);
  if (source?.startsWith("registry+")) return folder;
  while (licenseFiles(folder).length === 0 && !existsSync(join(folder, "Cargo.lock")) && dirname(folder) !== folder) folder = dirname(folder);
  return folder;
}

function copyLicense(crate: Crate, output: string, apacheText: string): void {
  const target = join(output, FOLDER_OF(crate));
  const source = licenseFolder(crate);
  const files = licenseFiles(source);
  mkdirSync(target, { recursive: true });
  for (const file of files) copyFileSync(join(source, file), join(target, file));
  if (files.length > 0) return;
  if (!crate.license?.split(/\s+OR\s+|\//).includes("Apache-2.0")) {
    throw new Error(`${crate.name} ${crate.version} ships no license text and is not offered under Apache-2.0`);
  }
  copyFileSync(apacheText, join(target, "LICENSE-APACHE"));
}

const FOLDER_OF = ({ name, version }: Crate): string => `${name}-${version}`;

function licensePage(output: string, crates: readonly Crate[]): string {
  const row = (title: string, folder: string): string => {
    const files = readdirSync(join(output, folder)).sort().map((file) => `<a href="${escape(`${folder}/${file}`)}">${escape(file)}</a>`);
    return `<li>${escape(title)}: ${files.join(", ")}</li>`;
  };
  const rows = crates.map((crate) => row(`${crate.name} ${crate.version}, ${crate.license ?? "license in its files"}`, FOLDER_OF(crate)));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Licenses of the engine modules</title>
</head>
<body>
<h1>Licenses of the engine modules</h1>
<ul>
${[...rows, row("Rust standard library", "rust-standard-library")].join("\n")}
</ul>
</body>
</html>
`;
}

function collect(root: string, output: string, list: string): void {
  const notices = join(run(root, "rustc", ["--print", "sysroot"]).trim(), "share/doc/rust");
  const crates = linkedCrates(root);
  rmSync(output, { recursive: true, force: true });
  for (const crate of crates) copyLicense(crate, output, join(notices, "licenses/Apache-2.0.txt"));
  mkdirSync(join(output, "rust-standard-library"));
  copyFileSync(join(notices, "COPYRIGHT-library.html"), join(output, "rust-standard-library/COPYRIGHT-library.html"));
  writeFileSync(join(output, "index.html"), licensePage(output, crates));
  writeFileSync(list, crates.map(({ name, version, license }) => `${name}\t${version}\t${license ?? ""}\n`).join(""));
}

const [root, output, list] = process.argv.slice(2);
if (!root || !output || !list) throw new Error("usage: licenses.ts <workspace> <output folder> <list of crates>");
collect(root, output, list);
