export type Code = "en" | "fr" | "ja";

export type Language = {
  code: Code;
  territory: string;
  name: string;
  missing: string;
  footer: {
    label: string;
    rights: string;
    game: { title: string; play: string; leaderboards: string; replays: string; status: string };
    project: { title: string; about: string; source: string; copy: string; decompilation: string; packages: string; contribute: string; report: string };
    languages: string;
  };
};

const EN: Language = {
  code: "en",
  territory: "en_US",
  name: "English",
  missing: "This page does not exist.",
  footer: {
    label: "Site map",
    rights:
      "Unofficial fan project, not affiliated with SQUARE ENIX. All rights to Dragon Quest Monsters: Joker and its music belong to ARMOR PROJECT, BIRD STUDIO, SQUARE ENIX and SUGIYAMA KOBO.",
    game: { title: "Game", play: "Open the viewer", leaderboards: "Leaderboards", replays: "Replays", status: "Server status" },
    project: {
      title: "Project", about: "About the project", source: "Source code", copy: "Backup copy on Codeberg", decompilation: "Decompilation", packages: "Packages", contribute: "Contribute", report: "Report a vulnerability",
    },
    languages: "Languages",
  },
};

const FR: Language = {
  code: "fr",
  territory: "fr_FR",
  name: "Français",
  missing: "Cette page n’existe pas.",
  footer: {
    label: "Plan du site",
    rights:
      "Projet de fans non officiel, sans lien avec SQUARE ENIX. Tous les droits sur Dragon Quest Monsters: Joker et sa musique appartiennent à ARMOR PROJECT, BIRD STUDIO, SQUARE ENIX et SUGIYAMA KOBO.",
    game: { title: "Jeu", play: "Ouvrir la visionneuse", leaderboards: "Classements", replays: "Rediffusions", status: "État du serveur" },
    project: {
      title: "Projet", about: "À propos du projet", source: "Code source", copy: "Copie de secours sur Codeberg", decompilation: "Décompilation", packages: "Paquets", contribute: "Contribuer", report: "Signaler une faille",
    },
    languages: "Langues",
  },
};

const JA: Language = {
  code: "ja",
  territory: "ja_JP",
  name: "日本語",
  missing: "このページは存在しません。",
  footer: {
    label: "サイトマップ",
    rights:
      "ファンによる非公式のプロジェクトであり、SQUARE ENIX とは関係ありません。『ドラゴンクエストモンスターズ ジョーカー』とその音楽の権利は、すべて ARMOR PROJECT、BIRD STUDIO、SQUARE ENIX、SUGIYAMA KOBO に帰属します。",
    game: { title: "ゲーム", play: "ビューアを開く", leaderboards: "ランキング", replays: "リプレイ", status: "サーバーの稼働状況" },
    project: {
      title: "プロジェクト", about: "プロジェクトについて", source: "ソースコード", copy: "Codeberg のバックアップ", decompilation: "逆コンパイル", packages: "パッケージ", contribute: "開発に参加する", report: "脆弱性を報告する",
    },
    languages: "言語",
  },
};

export const DEFAULT_LANGUAGE = EN;
export const LANGUAGES: readonly Language[] = [DEFAULT_LANGUAGE, FR, JA];

export const pathOf = (language: Language, path = "/"): string =>
  language === DEFAULT_LANGUAGE ? path : `/${language.code}${path}`;
