import type { Code } from "../../shared/languages.ts";
import { en } from "./en.ts";
import { fr } from "./fr.ts";
import { ja } from "./ja.ts";
import type { Text } from "./text.ts";

export const TEXTS: Record<Code, Text> = { en, fr, ja };
export const textOf = (language: string): Text => TEXTS[language as Code] ?? en;
