import assert from "node:assert/strict";
import { test } from "node:test";
import { formatsOf } from "../docs/commands.ts";
import { LANGUAGES } from "../../shared/languages.ts";
import { musicContent } from "../content.ts";
import { TEXTS } from "../locales/index.ts";
import { fill } from "../locales/text.ts";
import { sizeText } from "../locales/options.ts";
import { ACTIONS } from "../src/actions.ts";
import type { ExportStatus } from "../src/engine/contract.ts";
import { RequestError } from "../src/engine/contract.ts";
import { exportField, optionField } from "../src/export-fields.ts";
import type { ExportFormat, OptionRule, OptionValue } from "../src/exports.ts";
import { errorText } from "../src/failure.ts";
import { keptChoice, refusedValues, rulesOf } from "../src/exports.ts";
import type { Bench } from "./bench.ts";
import { bench, ROM } from "./bench.ts";
import { CONTRACT } from "./engine/contract.ts";
import { FAILING, Studio } from "./engine/studio.ts";
import { TRIAL } from "./engine/trial.ts";
import { FakeBrowser } from "./storage.ts";
import { TRIAL_FORMATS, trialText } from "./trial.ts";

const trialBench = (): Promise<Bench> => bench(new FakeBrowser().tab(), new Studio(TRIAL));
const FORMATS = formatsOf(CONTRACT);
const formatOf = (contract: typeof CONTRACT, name: string): ExportFormat => formatsOf(contract).find(({ format }) => format === name) ?? assert.fail(name);
const write = async ({ context }: Bench, field: string, value: string | boolean): Promise<void> => void (await (exportField(field) ?? assert.fail(field)).write(context, value, -1));
const read = ({ model, context }: Bench, field: string): unknown => exportField(field)?.read(model, -1, context.text);

function otherValue(rule: OptionRule): OptionValue {
  if (rule.type === "boolean") return rule.default !== true;
  if ("enum" in rule) return rule.enum.find((value) => value !== rule.default) ?? assert.fail("one value only");
  return "maxLength" in rule ? "x".repeat(rule.maxLength) : "maximum" in rule ? rule.maximum : assert.fail(rule.type);
}

test("each option of each format has its field in the page, and its value leaves in the request", async () => {
  for (const contract of [CONTRACT, TRIAL]) {
    const formats = formatsOf(contract);
    const page = musicContent(trialText(TEXTS.en), [], formats);
    for (const format of formats) {
      const block = new RegExp(`data-format="${format.format}"[^]*?\\n</div>\\n(?=<div class="settings"|<div id="export-warning")`).exec(page)?.[0] ?? assert.fail(format.format);
      const fields = [...block.matchAll(/data-field="(option\.[^"]+)"/g)].map(([, name]) => name);
      assert.deepEqual([...new Set(fields)], rulesOf(format).map(([name]) => optionField(name)));
      for (const [name, rule] of rulesOf(format)) {
        if ("enum" in rule && rule.enum.length === 1) continue;
        const made = await bench(new FakeBrowser().tab(), new Studio(contract));
        await write(made, "export_format", format.format);
        const value = otherValue(rule);
        await write(made, optionField(name), typeof value === "boolean" ? value : String(value));
        assert.equal(read(made, optionField(name)), value);
        const work = ACTIONS.export.run(made.context);
        const { params } = made.calls.find(({ method }) => method === "export.start") ?? assert.fail("no export");
        assert.deepEqual(params, { format: format.format, ...made.model.exportOptions, [name]: value });
        made.finishExport();
        await work;
        assert.equal(made.downloads.length, 1);
      }
    }
  }
});

test("each option of the engine, and each of its values, is named in the three languages, and no other", () => {
  const rules = new Map(FORMATS.flatMap(rulesOf));
  for (const { code } of LANGUAGES) {
    const { options } = TEXTS[code].export;
    assert.deepEqual(Object.keys(options).sort(), [...rules.keys()].sort(), code);
    for (const [name, rule] of rules) {
      if (!("enum" in rule) || options[name]?.unit) continue;
      assert.deepEqual(Object.keys(options[name]?.values ?? {}).sort(), rule.enum.map(String).sort(), `${code}: ${name}`);
    }
  }
});

test("a value that a format does not take is shown off, with its reason, in the three languages", () => {
  assert.deepEqual(refusedValues(formatOf(TRIAL, "trial"), "sample_rate", TRIAL_FORMATS), [32_768, 44_100]);
  assert.deepEqual(refusedValues(formatOf(TRIAL, "trial"), "bitrate", TRIAL_FORMATS), []);
  for (const [code, reason] of [["en", "Trial does not take 44,100 Hz, 32,768 Hz."], ["fr", "Trial n’accepte pas 44\u202f100 Hz, 32\u202f768 Hz."], ["ja", "Trial は 44,100 Hz、32,768 Hz に対応していません。"]] as const) {
    const page = musicContent(trialText(TEXTS[code]), [], TRIAL_FORMATS);
    assert.ok(page.includes(`<p id="export-trial-sample_rate-refused" class="reason">${reason}</p>`), code);
    assert.equal(page.match(/ disabled aria-describedby="export-trial-sample_rate-refused"/g)?.length, 2);
    const isRefusing = FORMATS.some((format) => rulesOf(format).some(([name]) => refusedValues(format, name, FORMATS).length > 0));
    assert.equal(/-refused| disabled/.test(musicContent(TEXTS[code], [])), isRefusing);
    for (const formats of [FORMATS, FORMATS.slice(0, 1)]) assert.equal(musicContent(TEXTS[code], [], formats).includes('id="export-family"'), new Set(formats.map(({ family }) => family)).size > 1);
  }
});

test("another format keeps the choices that it takes, and tells the one that it changes", async () => {
  const made = await trialBench();
  await write(made, "option.sample_rate", "44100");
  await write(made, "option.per_track", true);
  await write(made, "option.loops", "7");
  await write(made, "export_format", "aiff");
  assert.deepEqual([made.model.view.export_options, made.said], [{ sample_rate: 44_100, per_track: true, loops: 7 }, []]);
  await write(made, "export_family", "score");
  assert.deepEqual([made.model.view.export_format, made.model.view.export_options], ["trial", { per_track: true, loops: 7 }]);
  assert.deepEqual(made.said, ["Trial does not take 44,100 Hz. Sample rate: 48,000 Hz."]);
  assert.equal(made.model.exportOptions["sample_rate"], 48_000);
});

test("the artist waits for a format that takes one, and is not sent before", async () => {
  const made = await bench();
  await write(made, "export_format", "flac");
  await write(made, "option.artist", "作者 Zoé");
  await write(made, "export_format", "wav");
  assert.equal(Object.hasOwn(made.model.exportParams, "artist"), false);
  await write(made, "option.loops", "3");
  const kept = keptChoice(JSON.stringify(made.model.view), FORMATS);
  assert.deepEqual(kept, { export_format: "wav", export_options: { artist: "作者 Zoé", loops: 3 } });
  await write(made, "export_format", "flac");
  assert.deepEqual([made.model.exportParams["artist"], made.said], ["作者 Zoé", []]);
  for (const artist of ["x".repeat(65), "a\tb"]) await assert.rejects(write(made, "option.artist", artist), RequestError);
});

test("only the rendering comes from the playback, and an option left empty is not sent", async () => {
  const made = await trialBench();
  await write(made, "export_format", "trial");
  const { author, quality } = made.model.exportParams;
  assert.deepEqual([author, quality, read(made, "option.author")], [undefined, made.model.transport?.quality, ""]);
  await write(made, "option.author", "Someone");
  assert.equal(made.model.exportParams["author"], "Someone");
  await write(made, "option.author", "");
  assert.equal(Object.hasOwn(made.model.exportParams, "author"), false);
});

test("an entry of the registry that the page cannot show stops the making of the page, and is named", () => {
  const [wav = assert.fail("no format")] = FORMATS;
  const made = (change: object, options: object = {}): string => musicContent(TEXTS.fr, [], [...FORMATS, { ...wav, format: "x", ...change, options: { properties: { ...wav.options.properties, ...options } } }]);
  assert.match(made({}), /data-format="x"/);
  for (const [change, options, named] of [
    [{ family: "video" }, {}, /family video of the format x/],
    [{ presets: [{ id: "tiny", options: {} }] }, {}, /preset tiny of the format x/],
    [{ presets: [{ id: "best", options: { bitrate: 320 } }] }, {}, /option bitrate of the preset best of the format x/],
    [{ presets: [{ id: "best", options: { loops: 101 } }] }, {}, /option loops of the preset best of the format x/],
    [{}, { bit_depth: { type: "integer", enum: [16, 24], default: 16 } }, /option bit_depth of the format x/],
    [{}, { quality: { type: "string", enum: ["classic", "extreme"] } }, /value extreme of the option quality of the format x/],
    [{}, { loops: { type: "integer", minimum: 1, maximum: 9 } }, /option loops of the format x has no default/],
    [{}, { per_track: { type: "boolean" } }, /option per_track of the format x has no default/],
    [{}, { channels: { type: "integer", enum: [1, 2] } }, /option channels of the format x has no default/],
  ] as const) assert.throws(() => made(change, options), named);
});

test("a preset sets its options and leaves the others, and is the one shown while they stay", async () => {
  const made = await trialBench();
  await write(made, "export_format", "trial");
  assert.equal(read(made, "export_preset"), "best");
  await write(made, "option.gain", "2.5");
  await write(made, "export_preset", "balanced");
  assert.deepEqual([read(made, "export_preset"), made.model.view.export_options], ["balanced", { gain: 2.5, bitrate: 190, bitrate_mode: "variable" }]);
  await write(made, "option.bitrate", "200");
  assert.equal(read(made, "export_preset"), "");
});

test("the rendering is the one of the playback until the person chooses it", async () => {
  const made = await bench();
  for (const quality of ["classic", "ultra"]) {
    await made.api.request({ method: "transport.set", params: { quality } });
    assert.equal(read(made, "option.quality"), quality);
  }
  await write(made, "option.quality", "high");
  await made.api.request({ method: "transport.set", params: { quality: "classic" } });
  assert.deepEqual([read(made, "option.quality"), made.model.exportParams["quality"]], ["high", "high"]);
});

test("a kept choice that the formats no longer take gives the default", (context) => {
  const warned = context.mock.method(console, "warn", () => undefined);
  assert.deepEqual(keptChoice('{"export_format":"aiff","export_options":{"loops":4,"sample_rate":11025,"gone":1,"channels":"2"}}', FORMATS), { export_format: "aiff", export_options: { loops: 4 } });
  assert.deepEqual(keptChoice('{"export_format":"aiff"}', FORMATS), { export_format: "aiff", export_options: {} });
  for (const json of [null, "", "{", "1", "null", "[]", '{"export_format":"gone","export_options":{"loops":4}}', '{"export_format":1}']) assert.deepEqual(keptChoice(json, FORMATS), {}, String(json));
  assert.equal(warned.mock.callCount(), 2);
});

test("the button cancels the export that it started, and then nothing is downloaded", async () => {
  const made = await bench();
  const work = ACTIONS.export.run(made.context);
  assert.deepEqual([made.model.exported.state, ACTIONS.export.label(made.model)], ["running", "export_cancel"]);
  await ACTIONS.export.run(made.context);
  await work;
  assert.deepEqual([made.model.exported.state, ACTIONS.export.label(made.model), made.downloads.length], ["idle", "export", 0]);
});

test("an export that fails once its dialog is closed is told all the same", async () => {
  for (const [dialog, said] of [["export", []], ["none", ["The export failed: The file could hold 4 GiB or more."]]] as const) {
    const made = await bench();
    await made.api.request({ method: "song.rename", params: { title: FAILING } });
    await made.api.request({ method: "view.set", params: { dialog } });
    const work = ACTIONS.export.run(made.context);
    made.finishExport();
    await work;
    assert.deepEqual([made.said, made.downloads.length, ACTIONS.export.label(made.model)], [said, 0, "export"]);
  }
});

test("a song that cannot be exported turns the button off, and the refusal of a start reaches the person", async () => {
  const made = await bench();
  made.model.refreshEstimate();
  assert.equal(ACTIONS.export.enabled(made.model), true);
  await made.api.request({ method: "track.remove", params: { track: made.model.track?.id } });
  made.model.refreshEstimate();
  assert.ok(made.model.estimate instanceof RequestError && made.model.estimate.reason === "empty_song");
  assert.equal(ACTIONS.export.enabled(made.model), false);
  await assert.rejects(ACTIONS.export.run(made.context), RequestError);
  assert.equal((await made.api.request<ExportStatus>({ method: "export.status" })).state, "idle");
});

test("a song too heavy for the game is refused with what weighs and what to do, and a file of 4 GiB is another refusal", () => {
  const refusal = (reason: string): string => errorText(TEXTS.fr, new RequestError(-32_000, "engine", reason));
  assert.match(refusal("no_room"), /ses notes et ses réglages, sa banque et ses ondes.*Retirez des notes ou des réglages, ou exportez-le en son\.$/);
  assert.doesNotMatch(refusal("too_large"), /jeu/);
});

test("another ROM asks the size again, as it can change a refusal", async () => {
  const engine = new Studio();
  const made = await bench(new FakeBrowser().tab(), engine);
  const asked = (): number => engine.calls.filter((method) => method === "export.estimate").length;
  for (const _ of [1, 2]) made.model.refreshEstimate();
  assert.equal(asked(), 1);
  await made.api.loadRom(ROM.buffer);
  made.model.refreshEstimate();
  assert.equal(asked(), 2);
});

test("the help names each format of the registry, and none among what is not supported", () => {
  for (const { code } of LANGUAGES) {
    const { exported, coming, comma } = TEXTS[code];
    const names = FORMATS.map(({ name }) => name);
    assert.ok(musicContent(TEXTS[code], []).includes(`<p>${fill(exported, { formats: names.join(comma) })}</p>`), code);
    for (const name of names) assert.ok(!coming.includes(name), `${code}: ${name}`);
  }
});

test("a size is told in the unit that fits it", () => {
  assert.deepEqual([0, 999, 1_000, 4_812_345, 3_900_000_000, 5e12].map((bytes) => sizeText(TEXTS.en, bytes)), ["0 byte", "999 byte", "1 kB", "4.8 MB", "3.9 GB", "5,000 GB"]);
  assert.equal(sizeText(TEXTS.fr, 4_812_345).replace(/\s/g, " "), "4,8 Mo");
});
