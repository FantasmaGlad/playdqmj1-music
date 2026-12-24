import { escape } from "./escape.ts";
import type { Language } from "./languages.ts";
import type { Site } from "./site.ts";

export function shareImage({ host, name, texts }: Site, { code }: Language): string[] {
  const facts: [string, string][] = [
    ["og:image", `https://${host}/share/${code}.png`],
    ["og:image:type", "image/png"],
    ["og:image:width", "1280"],
    ["og:image:height", "640"],
    ["og:image:alt", [name, ...texts[code].share].join(" | ")],
  ];
  return [...facts.map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`), '<meta name="twitter:card" content="summary_large_image">'];
}
