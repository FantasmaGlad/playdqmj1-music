import { siteName } from "./crawlers.ts";
import { escape } from "./escape.ts";
import { FAVICON } from "./favicon.ts";
import { renderFooter } from "./footer.ts";
import type { Language } from "./languages.ts";
import { DEFAULT_LANGUAGE, LANGUAGES, pathOf } from "./languages.ts";
import { shareImage } from "./share.ts";
import type { Document, Site } from "./site.ts";
import { urlOf } from "./site.ts";

function asset(url: string): string {
  return url.endsWith(".css") ? `<link rel="stylesheet" href="${url}">` : `<script type="module" src="${url}"></script>`;
}

function head(title: string, extra: readonly string[], assets: readonly string[]): string {
  return [
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escape(title)}</title>`,
    ...FAVICON,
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

type Facts = { readonly title: string; readonly description: string; readonly url: string; readonly language: Language; readonly others: readonly Language[] };

function shared(site: Site, { title, description, url, language, others }: Facts): string[] {
  const facts: [string, string][] = [
    ["og:type", "website"],
    ["og:site_name", site.name],
    ["og:title", title],
    ["og:description", description],
    ["og:url", url],
    ["og:locale", language.territory],
    ...others.map((other): [string, string] => ["og:locale:alternate", other.territory]),
  ];
  const properties = facts.map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`);
  return [`<meta name="description" content="${escape(description)}">`, ...properties, ...shareImage(site, language)];
}

const services = ({ relations }: Site): string[] => relations.map(({ rel, type, href }) => `<link rel="${rel}" type="${escape(type)}" href="${href}">`);

function page(language: Language, head: string, content: string, footer: string): string {
  return `<!doctype html>
<html lang="${language.code}">
${head}
<body>
<main>
${content}
</main>
${footer}
</body>
</html>
`;
}

export function renderPage(site: Site, language: Language, assets: readonly string[]): string {
  const { title, description } = site.texts[language.code];
  const others = LANGUAGES.filter((other) => other !== language);
  const facts = shared(site, { title, description, url: urlOf(site, language), language, others });
  const extra = [...facts, ...addresses(site, language), ...services(site), siteName(site)];
  return page(language, head(title, extra, assets), site.content(language), renderFooter(site, language, pathOf(language)));
}

export function renderDocument(site: Site, { path, title, description, content }: Document, styles: readonly string[]): string {
  const url = `https://${site.host}${path}`;
  const facts = shared(site, { title, description, url, language: DEFAULT_LANGUAGE, others: [] });
  const extra = [...facts, `<link rel="canonical" href="${url}">`, ...services(site)];
  return page(DEFAULT_LANGUAGE, head(title, extra, styles), content(), renderFooter(site, DEFAULT_LANGUAGE, path));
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
