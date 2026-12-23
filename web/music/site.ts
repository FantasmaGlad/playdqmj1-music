import { escape } from "../shared/escape.ts";
import type { Site } from "../shared/site.ts";
import { musicContent } from "./content.ts";
import { TEXTS } from "./locales/index.ts";
import type { Text } from "./locales/text.ts";
import { keysText } from "./locales/text.ts";
import { SHORTCUTS } from "./src/shortcuts.ts";

const NAME = "PlayDQMJ1 Music";
const TITLE = `${NAME} | Dragon Quest Monsters: Joker`;

const shortcutRows = (text: Text): [string, string][] =>
  SHORTCUTS.map(({ keys, help }) => [keys.split(", ").map((each) => `<kbd>${escape(keysText(text, each))}</kbd>`).join(" "), text.help.keys[help]]);

export const MUSIC: Site = {
  folder: import.meta.dirname,
  host: "music.dqmj1.wiki",
  name: NAME,
  entries: ["style.css", "src/main.ts"],
  workers: { AUDIO_WORKLET_URL: "src/engine/worklet.ts", ROM_WORKER_URL: "src/rom/worker.ts" },
  modules: {
    "playdqmj1-music-wasm": "engine/playdqmj1_music_wasm.js",
    "playdqmj1-music-wasm-binary": "engine/playdqmj1_music_wasm_bg.wasm",
    "playdqmj1-music-worklet": "engine/playdqmj1_music_worklet.js",
    "playdqmj1-music-worklet-binary": "engine/playdqmj1_music_worklet_bg.wasm",
  },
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
  content: ({ code }) => musicContent(TEXTS[code], shortcutRows(TEXTS[code])),
};
