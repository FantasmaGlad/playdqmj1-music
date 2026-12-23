import type { Code, Language } from "./languages.ts";
import { pathOf } from "./languages.ts";

export type PageText = { title: string; description: string; share: readonly string[]; tools: { title: string; home: string } };

export type Site = {
  folder: string;
  host: string;
  name: string;
  entries: readonly string[];
  workers?: Readonly<Record<string, string>>;
  modules?: Readonly<Record<string, string>>;
  texts: Record<Code, PageText>;
  content: (language: Language) => string;
};

export const urlOf = (site: Site, language: Language): string => `https://${site.host}${pathOf(language)}`;
