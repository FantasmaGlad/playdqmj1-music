import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { serve } from "../shared/dev.ts";

const work = mkdtempSync(join(tmpdir(), "studio-dev-"));
const folder = join(work, "site");
mkdirSync(join(folder, "public"), { recursive: true });
writeFileSync(join(folder, "main.ts"), "console.log(1);\n");
writeFileSync(join(work, "secret.txt"), "secret");
const { modules: _, workers: __, ...plain } = MUSIC;
const server = await serve({ ...plain, folder, entries: ["main.ts"] }, join(work, "out"), 0, [folder]);
after(async () => {
  await server.close();
  rmSync(work, { recursive: true, force: true });
});

const rawStatus = (path: string): Promise<number> =>
  new Promise((resolve, reject) => {
    get({ host: "127.0.0.1", port: new URL(server.url).port, path }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    }).on("error", reject);
  });

test("the local server answers this computer only, with the policy of the published site", async () => {
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const response = await fetch(server.url);
  const published = readFileSync(join(import.meta.dirname, "../../scripts/check-published.sh"), "utf8");
  assert.equal(response.headers.get("content-security-policy"), /POLICY="([^"]+)"/.exec(published)?.[1]);
  assert.match(await response.text(), /<script type="module" src="\/dev\/reload\.js"><\/script>/);
});

test("the local server gives the files of the site and no other", async () => {
  assert.equal((await fetch(`${server.url}fr/`)).status, 200);
  assert.equal((await fetch(`${server.url}absent`)).status, 404);
  for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "//"]) assert.notEqual(await rawStatus(path), 200, path);
  assert.equal((await fetch(server.url, { method: "POST" })).status, 405);
});

test("a change of a source builds the site again and tells the page", async () => {
  const changes = await fetch(`${server.url}dev/changes`);
  const reader = changes.body?.pipeThrough(new TextDecoderStream()).getReader();
  assert.ok(reader);
  writeFileSync(join(folder, "main.ts"), "console.log(2);\n");
  let heard = "";
  while (!heard.includes("event: change")) heard += (await reader.read()).value ?? assert.fail("the server closed");
  await reader.cancel();
});
