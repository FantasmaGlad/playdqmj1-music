import { escape } from "../shared/escape.ts";
import type { Code } from "../shared/languages.ts";
import type { Site } from "../shared/site.ts";

const NAME = "PlayDQMJ1 Music";
const TITLE = `${NAME} | Dragon Quest Monsters: Joker`;

const LEADS: Record<Code, string> = {
  en: "Write music with the instruments of Dragon Quest Monsters: Joker, from your own ROM.",
  fr: "Composez avec les instruments de Dragon Quest Monsters: Joker, depuis votre propre ROM.",
  ja: "『ドラゴンクエストモンスターズ ジョーカー』の楽器を使い、ご自身の ROM から作曲できます。",
};

export const MUSIC: Site = {
  folder: import.meta.dirname,
  host: "music.dqmj1.wiki",
  name: NAME,
  entries: ["style.css"],
  texts: {
    en: {
      title: TITLE,
      description:
        "Write music with the instruments of Dragon Quest Monsters: Joker, from your own ROM, which stays in your browser. Unofficial fan project.",
    },
    fr: {
      title: TITLE,
      description:
        "Composez avec les instruments de Dragon Quest Monsters: Joker, depuis votre ROM, qui reste dans votre navigateur. Projet de fans non officiel.",
    },
    ja: {
      title: `${NAME} | ドラゴンクエストモンスターズ ジョーカー`,
      description:
        "『ドラゴンクエストモンスターズ ジョーカー』の楽器を使い、ご自身の ROM から作曲できます。ROM がブラウザの外へ送られることはありません。ファンによる非公式のプロジェクトです。",
    },
  },
  content: ({ code }) => `<h1>${escape(NAME)}</h1>\n<p>${escape(LEADS[code])}</p>`,
};
