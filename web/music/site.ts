import { escape } from "../shared/escape.ts";
import type { Document, Site } from "../shared/site.ts";
import { musicContent, NAME } from "./content.ts";
import { apiPage } from "./docs/api-page.ts";
import { cliPage } from "./docs/cli-page.ts";
import { WRITTEN_FILES } from "./docs/commands.ts";
import { apiCatalog, openrpc, PATHS, requestSchema } from "./docs/standards.ts";
import { TEXTS } from "./locales/index.ts";
import type { Text } from "./locales/text.ts";
import { keysText } from "./locales/text.ts";
import { SHORTCUTS } from "./src/shortcuts.ts";

const shortcutRows = (text: Text): [string, string][] =>
  SHORTCUTS.map(({ keys, help }) => [keys.split(", ").map((each) => `<kbd>${escape(keysText(text, each))}</kbd>`).join(" "), text.help.keys[help]]);

const DOCUMENTS: readonly Document[] = [
  {
    path: PATHS.api,
    title: `API | ${NAME}`,
    description: "Commands of the PlayDQMJ1 music editor for a script of the page: parameters, limits, results, refusals, events and examples.",
    labels: { en: "API", fr: "API", ja: "API" },
    content: apiPage,
  },
  {
    path: PATHS.cli,
    title: `Command line | ${NAME}`,
    description: `playdqmj1-music runs the commands of the music editor in a terminal and writes songs to ${WRITTEN_FILES} files, without a browser.`,
    labels: { en: "Command line", fr: "Ligne de commande", ja: "コマンドライン" },
    content: cliPage,
  },
];

export const MUSIC: Site = {
  folder: import.meta.dirname,
  host: "music.dqmj1.wiki",
  name: NAME,
  entries: ["style.css", "src/main.ts"],
  workers: { AUDIO_WORKLET_URL: "src/engine/worklet.ts", ROM_WORKER_URL: "src/rom/worker.ts", ENCODER_WORKER_URL: "src/engine/encoder-worker.ts" },
  modules: {
    "playdqmj1-music-wasm": "engine/playdqmj1_music_wasm.js",
    "playdqmj1-music-wasm-binary": "engine/playdqmj1_music_wasm_bg.wasm",
    "playdqmj1-music-mp3": "engine/playdqmj1_music_mp3.js",
    "playdqmj1-music-mp3-binary": "engine/playdqmj1_music_mp3_bg.wasm",
    "playdqmj1-music-worklet": "engine/playdqmj1_music_worklet.js",
    "playdqmj1-music-worklet-binary": "engine/playdqmj1_music_worklet_bg.wasm",
  },
  texts: {
    en: {
      title: "Dragon Quest Monsters Joker music editor | PlayDQMJ1",
      share: ["Write music with the instruments of", "Dragon Quest Monsters Joker"],
      description:
        "Write music with the instruments of Dragon Quest Monsters Joker, from your own ROM, and export it as sound or for the Nintendo DS. Unofficial fan project.",
      tools: { title: "Music", home: "Music editor" },
    },
    fr: {
      title: "Dragon Quest Monsters Joker, éditeur de musique | PlayDQMJ1",
      share: ["Composez avec les instruments de", "Dragon Quest Monsters Joker"],
      description:
        "Composez avec les instruments de Dragon Quest Monsters Joker, depuis votre ROM, et exportez en son ou pour la Nintendo DS. Projet de fans non officiel.",
      tools: { title: "Musique", home: "Éditeur de musique" },
    },
    ja: {
      title: "ドラゴンクエストモンスターズ ジョーカーの作曲ツール | PlayDQMJ1",
      share: ["ドラゴンクエストモンスターズ ジョーカー", "ゲームの楽器で作曲"],
      description:
        "『ドラゴンクエストモンスターズ ジョーカー』の楽器を使い、ご自身の ROM から作曲し、音声やニンテンドー DS 用のファイルに書き出せます。ROM がブラウザの外へ送られることはありません。ファンによる非公式のプロジェクトです。",
      tools: { title: "音楽", home: "作曲ツール" },
    },
  },
  documents: { styles: ["documents.css"], pages: DOCUMENTS },
  relations: [
    { rel: "service-desc", type: "application/json", href: PATHS.openrpc },
    { rel: "service-doc", type: "text/html", href: PATHS.api },
    { rel: "api-catalog", type: "application/linkset+json", href: PATHS.catalog },
  ],
  files: { [PATHS.openrpc]: openrpc, [PATHS.schema]: requestSchema, [PATHS.catalog]: apiCatalog },
  content: ({ code }) => musicContent(TEXTS[code], shortcutRows(TEXTS[code])),
};
