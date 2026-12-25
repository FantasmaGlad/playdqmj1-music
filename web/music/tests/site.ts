import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { Site } from "../../shared/site.ts";
import { MUSIC } from "../site.ts";

const EMPTY_MODULE = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);

type TestedSite = { readonly site: Site; readonly folder: string; readonly remove: () => void };

export function testedSite(engine = "tests/engine/studio.ts", content = MUSIC.content): TestedSite {
  const folder = mkdtempSync(join(tmpdir(), "studio-music-"));
  const module = join(folder, "module.wasm");
  writeFileSync(module, EMPTY_MODULE);
  const binary = relative(MUSIC.folder, module);
  const modules = {
    "playdqmj1-music-wasm": engine,
    "playdqmj1-music-wasm-binary": binary,
    "playdqmj1-music-mp3": "tests/engine/encoder.ts",
    "playdqmj1-music-mp3-binary": binary,
    "playdqmj1-music-worklet": "tests/engine/worklet.ts",
    "playdqmj1-music-worklet-binary": binary,
  };
  return { site: { ...MUSIC, modules, content }, folder, remove: () => rmSync(folder, { recursive: true, force: true }) };
}
