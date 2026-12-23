import { execFileSync } from "node:child_process";

export type Origin = { readonly version: string; readonly commit: string; readonly core: string; readonly client: string; readonly node: string };

const PINNED = /^source = "git\+https:\/\/github\.com\/FantasmaGlad\/playdqmj1-(core|client)\?rev=[0-9a-f]{40}#([0-9a-f]{40})"$/gm;
const SOURCES = "web/";
const GENERATED = ["web/music/engine/", "web/music/public/licenses/"];
const IGNORED = "!! ";

export function pinnedRevisions(lock: string): Pick<Origin, "core" | "client"> {
  const found = [...lock.matchAll(PINNED)];
  const only = (name: string): string => {
    const [revision, ...others] = new Set(found.filter((match) => match[1] === name).map((match) => match[2]));
    if (revision === undefined || others.length > 0) throw new Error(`Cargo.lock does not pin one revision of playdqmj1-${name}`);
    return revision;
  };
  return { core: only("core"), client: only("client") };
}

export function uncommittedFiles(repository: string): string[] {
  const status = ["status", "--porcelain", "-z", "--untracked-files=all", "--ignored=matching"];
  const entries = execFileSync("git", ["-C", repository, ...status], { encoding: "utf8" }).split("\0");
  return entries.filter((entry) => {
    if (!entry.startsWith(IGNORED)) return entry !== "";
    const path = entry.slice(IGNORED.length);
    return path.startsWith(SOURCES) && !GENERATED.includes(path);
  });
}
