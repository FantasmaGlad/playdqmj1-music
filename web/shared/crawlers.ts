import { LANGUAGES } from "./languages.ts";
import type { Site } from "./site.ts";
import { urlOf } from "./site.ts";

export const robots = ({ host }: Site): string => `User-agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`;

const addressesOf = (site: Site): string[] =>
  [...LANGUAGES.map((language) => urlOf(site, language)), ...site.documents.pages.map(({ path }) => `https://${site.host}${path}`)];

export const sitemap = (site: Site): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...addressesOf(site).map((address) => `  <url><loc>${address}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");

export function siteName({ name, host }: Site): string {
  const author = { "@type": "Person", name: "FantasmaGlad", url: "https://github.com/FantasmaGlad" };
  const facts = { "@context": "https://schema.org", "@type": "WebSite", name, alternateName: host, url: `https://${host}/`, author };
  return `<script type="application/ld+json">${JSON.stringify(facts).replaceAll("<", "\\u003c")}</script>`;
}
