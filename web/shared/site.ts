import type { Code, Language } from "./languages.ts";
import { pathOf } from "./languages.ts";

export type PageText = { title: string; description: string };

export type Site = {
  folder: string;
  host: string;
  name: string;
  entries: readonly string[];
  texts: Record<Code, PageText>;
  content: (language: Language) => string;
};

export const urlOf = (site: Site, language: Language): string => `https://${site.host}${pathOf(language)}`;
