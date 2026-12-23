import { MAX_TRACKS } from "../engine/contract.ts";

const NAMES = ["ground", "panel", "ink", "muted", "choice", "playing", "alert", "bar", "beat", "step", "black-row", "white-key", "black-key", "key-edge", "key-name"] as const;
type ColorName = (typeof NAMES)[number];

export type Palette = Readonly<Record<ColorName, string>> & { readonly tracks: readonly string[] };

export function readPalette(style: Pick<CSSStyleDeclaration, "getPropertyValue">): Palette {
  const read = (name: string): string => {
    const value = style.getPropertyValue(`--${name}`).trim();
    if (value === "") throw new Error(`the theme has no color --${name}`);
    return value;
  };
  const colors = Object.fromEntries(NAMES.map((name) => [name, read(name)])) as Record<ColorName, string>;
  return { ...colors, tracks: Array.from({ length: MAX_TRACKS }, (_, index) => read(`track-${index + 1}`)) };
}

export const trackColor = ({ tracks, ink }: Palette, index: number): string => tracks[index % tracks.length] ?? ink;
