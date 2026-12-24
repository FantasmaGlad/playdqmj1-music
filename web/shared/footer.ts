import { escape } from "./escape.ts";
import type { Language } from "./languages.ts";
import { LANGUAGES, pathOf } from "./languages.ts";
import { CONTRIBUTING, COPY, GAME, PROJECT, ROM_MAP, SECURITY, SOURCE } from "./links.ts";
import type { Site } from "./site.ts";

type Link = readonly [href: string, label: string, isHere?: boolean];

const hereMark = (isHere: boolean): string => (isHere ? ' aria-current="page"' : "");
const anchor = ([href, label, isHere = false]: Link): string => `<li><a href="${href}"${hereMark(isHere)}>${escape(label)}</a></li>`;

function column(title: string, items: readonly string[]): string {
  return `<div>\n<h2>${escape(title)}</h2>\n<ul>\n${items.join("\n")}\n</ul>\n</div>`;
}

const languageLink = (other: Language, isHere: boolean): string =>
  `<li><a href="${pathOf(other)}" lang="${other.code}" hreflang="${other.code}"${hereMark(isHere)}>${escape(other.name)}</a></li>`;

export function renderFooter({ texts }: Site, language: Language): string {
  const { label, rights, game, project, languages } = language.footer;
  const home = pathOf(language);
  const games: Link[] = [
    [`${GAME}${home}`, game.play],
    [`${GAME}${home}leaderboards`, game.leaderboards],
    [`${GAME}${home}replays`, game.replays],
    [`${GAME}${home}status`, game.status],
  ];
  const projects: Link[] = [
    [`${PROJECT}${home}`, "dqmj1.wiki"],
    [SOURCE, project.source],
    [COPY, project.copy],
    [`${ROM_MAP}${home}`, project.decompilation],
    [CONTRIBUTING, project.contribute],
    [`${SECURITY}${home}`, project.report],
  ];
  const { title, home: name } = texts[language.code].tools;
  const tools: Link[] = [[home, name, true]];
  return `<footer>
<nav class="columns" aria-label="${escape(label)}">
<div class="about">
<p class="brand">PlayDQMJ1</p>
<p class="rights">${escape(rights)}</p>
</div>
${column(game.title, games.map(anchor))}
${column(project.title, projects.map(anchor))}
${column(title, tools.map(anchor))}
${column(languages, LANGUAGES.map((other) => languageLink(other, other === language)))}
</nav>
</footer>`;
}
