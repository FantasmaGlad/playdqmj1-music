export const CUT_TITLE = /\bMonsters\s*(?:[:：|–—]|<br\s*\/?>)\s*Joker/i;

const REFUSED = [
  /\broms? downloads?\b/i, /\bdownload(?:s|ing)?\b.{0,60}\broms?\b/i, /\bfree\b.{0,40}\broms?\b/i,
  /\btélécharge.{0,60}\broms?\b/i, /\broms? gratuite?s?\b/i, /ROM ?(?:の|を)?(?:無料)?ダウンロード/i,
  /[eé]mulat/i, /エミュ/, /\bofficial\b/i, /(?<!non )officiel/i, /(?<!非)公式/, /\bremakes?\b/i, /リメイク/,
  /\b(?:best|greatest|ultimate|perfect|fastest|amazing)\b/i, /\b(?:meilleure?s?|parfaite?s?|ultimes?)\b/i, /最高|最強|究極|完璧/,
  CUT_TITLE,
];
const PLANNED = /\b(?:battles?|combats?|match(?:e?s)?|online|en ligne|multiplayer|multijoueur|replays?|rediffusions?|leaderboards?|classements?)\b|バトル|戦闘|対戦|オンライン|リプレイ|ランキング/i;

export const refusedIn = (text: string): string[] => REFUSED.flatMap((pattern) => pattern.exec(text)?.[0] ?? []);
export const plannedIn = (title: string): string | undefined => PLANNED.exec(title)?.[0];
