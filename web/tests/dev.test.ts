import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { MUSIC } from "../music/site.ts";
import { fileIn, serve } from "../shared/dev.ts";

const work = mkdtempSync(join(tmpdir(), "studio-dev-"));
const folder = join(work, "site");
mkdirSync(join(folder, "public"), { recursive: true });
writeFileSync(join(folder, "main.ts"), "console.log(1);\n");
writeFileSync(join(work, "secret.txt"), "secret");
const { modules: _, workers: __, ...plain } = MUSIC;
const server = await serve({ ...plain, folder, entries: ["main.ts"], documents: { styles: [], pages: [] } }, join(work, "out"), 0, [folder]);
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
  assert.ok((await fetch(`${server.url}absent`)).headers.get("content-security-policy"));
  const out = join(work, "out");
  assert.equal(fileIn(out, "/"), join(out, "index.html"));
  for (const name of ["/../secret.txt", "/fr/../../secret.txt", "../out-of/index.html"]) assert.equal(fileIn(out, name), null, name);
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

test("changes in a row leave the site whole, and one that cannot be built leaves the last one", async (context) => {
  const told = context.mock.method(console, "error", () => undefined);
  const built = context.mock.method(console, "log", () => undefined);
  const wait = async (until: () => boolean): Promise<void> => {
    for (let turn = 0; !until(); turn += 1) {
      assert.ok(turn < 500, "nothing was told within 5 s");
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
  };
  for (let round = 0; round < 5; round += 1) {
    writeFileSync(join(folder, "main.ts"), `console.log("round ${round}");\n`);
    for (let read = 0; read < 25; read += 1) {
      const response = await fetch(server.url);
      const script = /src="(\/assets\/[^"]+)"/.exec(await response.text())?.[1] ?? "";
      assert.equal(response.status, 200);
      const answer = await fetch(new URL(script, server.url));
      assert.ok(answer.status === 200 || !(await (await fetch(server.url)).text()).includes(script), script);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
  }
  await wait(() => built.mock.callCount() > 0);
  writeFileSync(join(folder, "main.ts"), "const = ;\n");
  await wait(() => told.mock.callCount() > 0);
  assert.match(String(told.mock.calls[0]?.arguments[0]), /main\.ts/);
  assert.equal((await fetch(server.url)).status, 200);
});
