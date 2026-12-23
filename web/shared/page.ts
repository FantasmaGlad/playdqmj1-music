import { siteName } from "./crawlers.ts";
import { escape } from "./escape.ts";
import type { Language } from "./languages.ts";
import { DEFAULT_LANGUAGE, LANGUAGES, pathOf } from "./languages.ts";
import { COPY, PROJECT, SECURITY, SOURCE } from "./links.ts";
import { shareImage } from "./share.ts";
import type { Site } from "./site.ts";
import { urlOf } from "./site.ts";

const anchor = (href: string, label: string): string => `<li><a href="${href}">${escape(label)}</a></li>`;

function asset(url: string): string {
  return url.endsWith(".css") ? `<link rel="stylesheet" href="${url}">` : `<script type="module" src="${url}"></script>`;
}

function head(title: string, extra: readonly string[], assets: readonly string[]): string {
  return [
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escape(title)}</title>`,
    ...extra,
    ...assets.map(asset),
    "</head>",
  ].join("\n");
}

function addresses(site: Site, language: Language): string[] {
  const links = LANGUAGES.map((other): [string, string] => [other.code, urlOf(site, other)]);
  return [
    `<link rel="canonical" href="${urlOf(site, language)}">`,
    ...[...links, ["x-default", urlOf(site, DEFAULT_LANGUAGE)]].map(
      ([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`,
    ),
  ];
}

function shared(site: Site, language: Language): string[] {
  const { title, description } = site.texts[language.code];
  const facts: [string, string][] = [
    ["og:type", "website"],
    ["og:site_name", site.name],
    ["og:title", title],
    ["og:description", description],
    ["og:url", urlOf(site, language)],
    ["og:locale", language.territory],
    ...LANGUAGES.filter((other) => other !== language).map((other): [string, string] => ["og:locale:alternate", other.territory]),
  ];
  return facts.map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`);
}

function column(title: string, items: readonly string[]): string {
  return `<div>\n<h2>${escape(title)}</h2>\n<ul>\n${items.join("\n")}\n</ul>\n</div>`;
}

function footer(language: Language): string {
  const { label, rights, project, source, copy, report, languages } = language.footer;
  const home = pathOf(language);
  const links = [
    anchor(`${PROJECT}${home}`, "dqmj1.wiki"),
    anchor(SOURCE, source),
    anchor(COPY, copy),
    anchor(`${SECURITY}${home}`, report),
  ];
  const others = LANGUAGES.map((other) => {
    const here = other === language ? ' aria-current="page"' : "";
    return `<li><a href="${pathOf(other)}" lang="${other.code}" hreflang="${other.code}"${here}>${escape(other.name)}</a></li>`;
  });
  return `<footer>
<p>${escape(rights)}</p>
<nav aria-label="${escape(label)}">
${column(project, links)}
${column(languages, others)}
</nav>
</footer>`;
}

export function renderPage(site: Site, language: Language, assets: readonly string[]): string {
  const { title, description } = site.texts[language.code];
  const extra = [`<meta name="description" content="${escape(description)}">`, ...addresses(site, language), ...shared(site, language), ...shareImage(site, language), siteName(site)];
  return `<!doctype html>
<html lang="${language.code}">
${head(title, extra, assets)}
<body>
<main>
${site.content(language)}
</main>
${footer(language)}
</body>
</html>
`;
}

export function renderMissing(site: Site, styles: readonly string[]): string {
  const languages = LANGUAGES.map(
    (language) =>
      `<p lang="${language.code}">${escape(language.missing)} <a href="${pathOf(language)}">${escape(site.name)}</a></p>`,
  );
  return `<!doctype html>
<html lang="${DEFAULT_LANGUAGE.code}">
${head(`404 | ${site.name}`, ['<meta name="robots" content="noindex">'], styles)}
<body>
<main>
<h1>404</h1>
${languages.join("\n")}
</main>
</body>
</html>
`;
}
