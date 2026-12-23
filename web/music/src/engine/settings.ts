export type SettingRange = readonly [min: number, max: number];

export const SETTING_RANGES = {
  volume: [0, 127],
  expression: [0, 127],
  pan: [0, 127],
  tempo: [1, 400],
  program: [0, 127],
  bend: [-128, 127],
  bend_range: [0, 127],
  transpose: [-64, 63],
  priority: [0, 127],
  modulation_depth: [0, 127],
  modulation_speed: [0, 127],
  modulation_range: [0, 127],
  modulation_delay: [0, 1000],
  modulation_target: [0, 2],
  portamento: [0, 1],
  portamento_key: [0, 127],
  portamento_time: [0, 127],
  sweep: [-1000, 1000],
  attack: [0, 127],
  decay: [0, 127],
  sustain: [0, 127],
  release: [0, 127],
  tie: [0, 1],
  player_volume: [0, 127],
} as const satisfies Record<string, SettingRange>;

export type SettingName = keyof typeof SETTING_RANGES;
export const SETTING_NAMES = Object.keys(SETTING_RANGES) as SettingName[];
