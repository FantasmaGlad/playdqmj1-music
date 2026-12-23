import { MUSIC } from "./site.ts";

const { name, host, texts } = MUSIC;

export const CARDS = Object.fromEntries(Object.entries(texts).map(([code, { share }]) => [code, { title: name, lines: share, address: host }]));
