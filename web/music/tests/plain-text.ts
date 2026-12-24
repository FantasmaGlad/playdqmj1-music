const SIGNS: Readonly<Record<string, string>> = { "&quot;": '"', "&lt;": "<", "&gt;": ">", "&amp;": "&" };

export const plainText = (html: string): string =>
  Array.from(html.matchAll(/>([^<]+)/g), ([, text = ""]) => text)
    .join("")
    .replace(/&(?:quot|lt|gt|amp);/g, (sign) => SIGNS[sign] ?? sign);
