import { escape } from "./escape.ts";
import type { Language } from "./languages.ts";
import { DEFAULT_LANGUAGE, LANGUAGES, pathOf } from "./languages.ts";
import { CONTRIBUTING, COPY, GAME, PACKAGES, PROJECT, ROM_MAP, SECURITY, SOURCE } from "./links.ts";
import type { Site } from "./site.ts";

type Link = readonly [href: string, label: string, isHere?: boolean, language?: Language];

const hereMark = (isHere: boolean): string => (isHere ? ' aria-current="page"' : "");
const anchor = ([href, label, isHere = false, language]: Link): string =>
  `<li><a href="${href}"${language ? ` hreflang="${language.code}"` : ""}${hereMark(isHere)}>${escape(label)}</a></li>`;

function column(title: string, items: readonly string[]): string {
  return `<div>\n<h2>${escape(title)}</h2>\n<ul>\n${items.join("\n")}\n</ul>\n</div>`;
}

const languageLink = (other: Language, isHere: boolean): string =>
  `<li><a href="${pathOf(other)}" lang="${other.code}" hreflang="${other.code}"${hereMark(isHere)}>${escape(other.name)}</a></li>`;

export function renderFooter({ documents, texts }: Site, language: Language, path: string): string {
  const { label, rights, game, project, languages } = language.footer;
  const home = pathOf(language);
  const games: Link[] = [
    [`${GAME}${home}`, game.play],
    [`${GAME}${home}leaderboards`, game.leaderboards],
    [`${GAME}${home}replays`, game.replays],
    [`${GAME}${home}status`, game.status],
  ];
  const projects: Link[] = [
    [`${PROJECT}${home}project/`, project.about],
    [SOURCE, project.source],
    [COPY, project.copy],
    [`${ROM_MAP}${home}`, project.decompilation],
    [`${PACKAGES}${home}`, project.packages],
    [CONTRIBUTING, project.contribute],
    [`${SECURITY}${home}`, project.report],
  ];
  const { title, home: name } = texts[language.code].tools;
  const isHome = path === home;
  const tools: Link[] = [[home, name, isHome], ...documents.pages.map((each): Link => [each.path, each.labels[language.code], each.path === path, DEFAULT_LANGUAGE])];
  return `<footer>
<nav class="columns" aria-label="${escape(label)}">
<div class="about">
<p class="brand">PlayDQMJ1</p>
<p class="rights">${escape(rights)}</p>
</div>
${column(game.title, games.map(anchor))}
${column(project.title, projects.map(anchor))}
${column(title, tools.map(anchor))}
${column(languages, LANGUAGES.map((other) => languageLink(other, isHome && other === language)))}
</nav>
</footer>`;
}
