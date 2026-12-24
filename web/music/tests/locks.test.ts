import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectLocks } from "../src/project-locks.ts";

test("a lock given back before it is granted is free, for this tab and for the others", async (context) => {
  const { locks } = navigator;
  const request = locks.request.bind(locks) as (...given: unknown[]) => Promise<unknown>;
  context.mock.method(locks, "request", async (...given: unknown[]) => {
    await new Promise((resolve) => { setImmediate(resolve); });
    return request(...given);
  });
  const [tab, other] = [new ProjectLocks(), new ProjectLocks()];
  const names = Array.from({ length: 12 }, (_, index) => `song-${index}`);
  const claims = names.map((name) => tab.claim(name, 0));
  await Promise.all(names.map((name) => tab.release(name)));
  assert.deepEqual(await Promise.all(claims), names.map(() => true));
  assert.deepEqual([...(await other.taken())], []);
  assert.equal(await other.claim("song-0", 0), true);
  assert.equal(await tab.claim("song-0", 0), false);
  await tab.release("song-0");
  assert.deepEqual([...(await tab.taken())], ["song-0"]);
  await other.release("song-0");
});
