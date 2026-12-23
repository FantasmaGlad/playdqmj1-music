import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");

test("the browser image is pinned to the locked version of the test runner", () => {
  const locked = /^ {2}'@playwright\/test@(\d+\.\d+\.\d+)':$/m.exec(read("pnpm-lock.yaml"))?.[1];
  const images = read(".github/workflows/ci.yml").match(/\bmcr\.microsoft\.com\/playwright\S*/g);
  assert.ok(locked);
  assert.ok(images);
  for (const image of images) assert.equal(/^\S+\/playwright:v([\d.]+)-noble@sha256:[0-9a-f]{64}$/.exec(image)?.[1], locked, image);
});
