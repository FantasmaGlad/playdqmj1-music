import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FAINTEST } from "../src/draw/grid.ts";
import { trackColor, readPalette } from "../src/draw/palette.ts";
import { MUSIC } from "../site.ts";

const COLOR = /#[0-9a-f]{3,8}(?![\w"-])|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(|\b(?:white|black|red|green|blue|yellow|gray|grey|silver|gold|navy|orange|purple)\b(?=\s*[;,"'])/i;
const THEME = readFileSync(join(MUSIC.folder, "theme.css"), "utf8");
const variables = new Map([...THEME.matchAll(/--([\w-]+):\s*(#[0-9A-F]{6})\b/g)].map(([, name = "", value = ""]) => [name, value]));
const valueOf = (name: string): string => variables.get(name) ?? assert.fail(`no color ${name}`);

type Triple = readonly [number, number, number];
const linear = (color: string): Triple => {
  const part = (at: number): number => {
    const value = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return [part(1), part(3), part(5)];
};
const luminance = (color: string): number => {
  const [red, green, blue] = linear(color);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(valueOf(a)), luminance(valueOf(b))].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
const perceived = (color: string): Triple => {
  const [red, green, blue] = linear(color);
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const middle = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * middle - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * middle + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * middle - 0.808675766 * short,
  ];
};
const distance = (a: string, b: string): number => {
  const [first, second] = [perceived(valueOf(a)), perceived(valueOf(b))];
  return Math.hypot(...first.map((value, index) => value - (second[index] ?? 0)));
};

const TRACKS = Array.from({ length: 16 }, (_, index) => `track-${index + 1}`);

test("a color is written in the theme and nowhere else", () => {
  const files = readdirSync(MUSIC.folder, { recursive: true, encoding: "utf8" }).filter(
    (name) => /\.(?:css|ts)$/.test(name) && name !== "theme.css" && !/^(?:tests|engine)\//.test(name),
  );
  assert.ok(files.includes("styles/layout.css") && files.includes("src/draw/grid.ts"));
  for (const name of files) assert.doesNotMatch(readFileSync(join(MUSIC.folder, name), "utf8"), COLOR, name);
});

test("text has the contrast of WCAG 2.2 level AA", () => {
  const pairs = [
    ["ink", "ground"], ["ink", "panel"], ["ink", "over"], ["ink", "chosen"], ["muted", "panel"], ["muted", "ground"], ["muted", "chosen"], ["muted", "over"],
    ["choice", "panel"], ["on-choice", "choice"], ["playing", "panel"], ["alert", "panel"], ["key-name", "white-key"], ["key-name", "playing"],
  ] as const;
  for (const [text = "", ground = ""] of pairs) assert.ok(contrast(text, ground) >= 4.5, `${text} on ${ground}: ${contrast(text, ground).toFixed(2)}`);
});

test("a control, a note and a mark stand out of the panel", () => {
  for (const name of ["edge", "choice", "playing", "alert", "bar", ...TRACKS]) {
    assert.ok(contrast(name, "panel") >= 3, `${name}: ${contrast(name, "panel").toFixed(2)}`);
  }
});

test("the softest note stands out of the rows that it is drawn on", () => {
  for (const track of [...TRACKS, "choice", "alert", "muted"]) {
    for (const row of ["panel", "black-row"]) {
      const mixed = [1, 3, 5].map((at) => {
        const [over, under] = [track, row].map((name) => Number.parseInt(valueOf(name).slice(at, at + 2), 16)) as [number, number];
        return Math.round(over * FAINTEST + under * (1 - FAINTEST)).toString(16).padStart(2, "0");
      });
      variables.set("mixed", `#${mixed.join("")}`);
      assert.ok(contrast("mixed", row) >= 3, `${track} on ${row}: ${contrast("mixed", row).toFixed(2)}`);
    }
  }
  variables.delete("mixed");
});

test("the sixteen tracks have colors that differ from each other and from a selected or lost note", () => {
  const names = [...TRACKS, "choice", "alert"];
  for (const [index, name] of names.entries()) {
    for (const other of names.slice(0, index)) assert.ok(distance(name, other) >= 0.1, `${name} and ${other}: ${distance(name, other).toFixed(3)}`);
  }
});

test("the drawings read their colors from the theme", () => {
  const palette = readPalette({ getPropertyValue: (name) => ` ${valueOf(name.slice(2))}` });
  assert.equal(palette.panel, valueOf("panel"));
  assert.equal(trackColor(palette, 17), valueOf("track-2"));
  assert.throws(() => readPalette({ getPropertyValue: () => "" }), /no color/);
});
