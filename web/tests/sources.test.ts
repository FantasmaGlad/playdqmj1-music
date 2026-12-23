import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../..");
const UNSAFE = [
  /\b(?:inner|outer|insertAdjacent|set)HTML(?:Unsafe)?\b/, /\bdocument\.write(?:ln)?\b/, /\b(?:srcdoc|createContextualFragment|DOMParser|parseHTMLUnsafe)\b/, /javascript:/i,
  /\beval\s*\(/, /\bnew\s+Function\b/, /:\s*any\b/,
];

test("no source turns text into markup or code", () => {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "web/*.ts"], { cwd: root, encoding: "utf8" });
  const files = listed.split("\n").filter((file) => file !== "" && !file.startsWith("web/tests/"));
  assert.ok(files.includes("web/shared/page.ts"));
  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    for (const pattern of UNSAFE) assert.doesNotMatch(source, pattern, file);
  }
});
