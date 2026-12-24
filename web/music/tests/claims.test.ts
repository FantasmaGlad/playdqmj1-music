import assert from "node:assert/strict";
import { test } from "node:test";
import { apiPage } from "../docs/api-page.ts";
import { cliPage } from "../docs/cli-page.ts";
import { COMMANDS, ENGINE_COMMANDS, PAGE_COMMANDS } from "../docs/commands.ts";
import type { MethodHelp, Transport } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import type { Bench } from "./bench.ts";
import { plainText } from "./plain-text.ts";
import { ENGINE_REFUSALS, PAGE_REFUSALS, pageBench, refusingBench } from "./real.ts";

const API = plainText(apiPage());
const CLI = plainText(cliPage());
const says = (page: string, ...claims: string[]): void => { for (const claim of claims) assert.ok(page.includes(claim), claim); };

async function stateOf({ api, model }: Bench): Promise<string> {
  const read = ["song.get", "transport.status", "budget.get", "export.status", "rom.status", "view.get"];
  const states = await Promise.all(read.map((method) => api.request({ method })));
  return JSON.stringify([states, model.clipboard, model.track && model.notesOf(model.track.id)]);
}

const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => assert.fail("nothing is refused"), (error: unknown) => error);

test("a refused command leaves the song, the playback and the view, and says why", async () => {
  says(API, "A refused command leaves the song, the playback and the view as they are, and rejects its promise with an error, whose code and reason are below and whose message gives the detail.");
  for (const refusal of [...PAGE_REFUSALS, ...ENGINE_REFUSALS]) {
    const made = await refusingBench(refusal);
    await made.api.request({ method: "transport.play", params: { from: 3 } });
    const before = await stateOf(made);
    assert.match(before, /"state":"playing"/);
    const error = await caught(made.api.request(refusal));
    assert.ok(error instanceof RequestError && error.message !== "" && API.includes(`${error.code}`) && API.includes(`${error.reason}`), refusal.method);
    assert.equal(await stateOf(made), before, `${refusal.method}: ${refusal.reason}`);
  }
});

test("a refusal without a reason, and the ones of the page for a parameter, are as told", async () => {
  says(API, "A reason may be null.", "A command of the page refuses a wrong parameter with the code -32602 and a reason, unsupported for a field that it does not know.");
  const { api } = await pageBench();
  for (const [call, code, reason] of [[{ method: "nothing" }, -32_601, null], [{ method: "song.rename" }, -32_602, null], [{ method: "view.set", params: { nonsense: 1 } }, -32_602, "unsupported"], [{ method: "view.set", params: { left: -1 } }, -32_602, "out_of_range"]] as const) {
    const error = await caught(api.request(call));
    assert.ok(error instanceof RequestError);
    assert.deepEqual([error.code, error.reason], [code, reason], call.method);
  }
});

test("the members do what the reference tells", async () => {
  says(
    API, "Runs a command and returns a promise of its result. params may be left out when no field is required.",
    "Returns a promise of every command that this page lists, as data: name, help, parameters, result, example, reasons and events.",
    "Calls listener with the parameters of each event of this name, and returns a function that stops it.",
    "Runs export.take: a Blob of the last finished export, or null.", "Runs rom.load with a File, a Blob or an ArrayBuffer.",
  );
  for (const { name, params } of COMMANDS) {
    if (params.oneOf || (params.required ?? []).length > 0) continue;
    await (await pageBench()).api.request({ method: name });
  }
  const { api } = await pageBench();
  const described: readonly MethodHelp[] = await api.describe();
  assert.deepEqual(described.map(({ name }) => name), COMMANDS.map(({ name }) => name));
  for (const each of described) assert.deepEqual(Object.keys(each).sort(), ["events", "example", "help", "name", "params", "reasons", "result"]);
  const heard: unknown[] = [];
  const stop = api.on("song.changed", (params) => void heard.push(params));
  const { revision } = await api.request<{ revision: number }>({ method: "song.rename", params: { title: "a" } });
  stop();
  await api.request({ method: "song.rename", params: { title: "b" } });
  assert.deepEqual(heard, [{ revision }]);
  assert.equal(await api.takeExport(), null);
  await api.request({ method: "export.start", params: { format: "wav", sample_rate: 48_000, loops: 1, fade_seconds: 0 } });
  while ((await api.request<{ state: string }>({ method: "export.status" })).state === "running");
  assert.ok((await api.takeExport()) instanceof Blob);
});

test("a step lasts what the reference tells, and the commands are as many", async () => {
  says(API, "A step is a 48th of a quarter note.", `${COMMANDS.length} commands: the page and the command line take those of the engine, the page alone takes its own.`);
  says(CLI, `It takes the ${ENGINE_COMMANDS.length} commands of the engine`);
  const { api } = await pageBench();
  await api.request({ method: "track.update", params: { track: 1, steps: 4_800 } });
  await api.request({ method: "setting.set", params: { track: 1, at: 0, name: "tempo", value: 60 } });
  const { seconds } = await api.request<Transport>({ method: "transport.seek", params: { at: 480 } });
  assert.ok(Math.abs(seconds - 10) < 0.05, String(seconds));
  for (const { name } of PAGE_COMMANDS) assert.ok(!ENGINE_COMMANDS.some((each) => each.name === name), name);
});
