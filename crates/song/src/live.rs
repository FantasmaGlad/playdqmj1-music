use std::collections::{BTreeMap, BTreeSet};

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::prepared::{NOISE_KIND, PSG_KIND, Region, SequenceParts, Summary, Wave};

use crate::bank::Instruments;
use crate::chase::Chase;
use crate::compile::{CompileError, Programs, compile};
use crate::pace::DEFAULT_TEMPO;
use crate::repeat::place_of;
use crate::setting::{NOT_IMPOSED, Name, Value};
use crate::song::{Event, HIGHEST_KEY, Kind, Note, STEPS_PER_QUARTER, Song, Track};

pub const PREVIEWS: u8 = 8;
pub const FIRST_PREVIEW_PLAYER: u8 = 16;
const FIRST_NAMED: u16 = PREVIEWS as u16;
const MAX_NAMED: usize = 16_384;
const FIRST_UNNAMED: u16 = FIRST_NAMED + MAX_NAMED as u16;
const PREVIEW_PRIORITY: u8 = 127;
const SLOWEST_PREVIEW_RELEASE: i32 = 24;
pub const PREVIEW_SECONDS: u32 = 60;
const PREVIEW_STEPS: u32 = PREVIEW_SECONDS * DEFAULT_TEMPO.unsigned_abs() * STEPS_PER_QUARTER / 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct VoiceName {
    pub track: u32,
    pub key: u8,
}

#[derive(Debug, Clone, Default)]
pub struct VoiceNames {
    known: BTreeMap<(VoiceName, u16), u16>,
    names: Vec<Option<VoiceName>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Voice {
    Preview(u8),
    Named(VoiceName),
}

impl VoiceNames {
    fn index(&mut self, name: VoiceName, wave: u16) -> Option<u16> {
        if let Some(&index) = self.known.get(&(name, wave)) {
            return Some(index);
        }
        if self.names.len() >= MAX_NAMED {
            return FIRST_UNNAMED.checked_add(wave);
        }
        let index = FIRST_NAMED + self.names.len() as u16;
        self.names.push(Some(name));
        self.known.insert((name, wave), index);
        Some(index)
    }

    pub fn voice(&self, index: u16) -> Option<Voice> {
        if index < u16::from(PREVIEWS) {
            return Some(Voice::Preview(index as u8));
        }
        let named = self
            .names
            .get(usize::from(index.checked_sub(FIRST_NAMED)?))?;
        named.map(Voice::Named)
    }

    pub fn retire(&mut self) {
        if self.names.len() > MAX_NAMED / 2 {
            self.names.clear();
        }
        self.known.clear();
        self.names.fill(None);
    }
}

#[derive(Debug, Default)]
struct UsedPrograms {
    used: BTreeMap<(u32, u16), u16>,
}

impl Programs for UsedPrograms {
    fn program(&mut self, track: &Track, program: u16) -> u16 {
        let next = self.used.len() as u16;
        *self.used.entry((track.id, program)).or_insert(next)
    }
}

fn keys_of(track: &Track) -> BTreeSet<u8> {
    let settings = track.settings().filter_map(|(_, name, value)| match value {
        Value::Fixed(value) if name == Name::Transpose => Some(value),
        _ => None,
    });
    let transposed: BTreeSet<i32> = settings.chain([0]).collect();
    let keys: BTreeSet<u8> = track.notes().map(|(_, note)| note.key).collect();
    let sounding = keys.iter().flat_map(|key| {
        let places = transposed.iter().map(|by| i32::from(*key) + by);
        places.map(|key| key.clamp(0, i32::from(HIGHEST_KEY)) as u8)
    });
    sounding.collect()
}

#[derive(Debug, Default)]
struct Waves {
    table: Vec<Wave>,
    samples: Vec<i16>,
    kept: BTreeMap<u16, Wave>,
}

impl Waves {
    fn keep(&mut self, instruments: &Instruments, index: u16) -> Option<Wave> {
        if let Some(wave) = self.kept.get(&index) {
            return Some(*wave);
        }
        let wave = instruments.wave(index)?;
        let samples = instruments.guarded(wave)?;
        let moved = u32::try_from(self.samples.len()).ok()?;
        let start = moved + playdqmj1_audio::prepared::LEAD as u32;
        self.samples.extend(samples);
        let wave = Wave { start, ..*wave };
        self.kept.insert(index, wave);
        Some(wave)
    }

    fn place(&mut self, at: u16, wave: Wave) {
        let at = usize::from(at);
        if self.table.len() <= at {
            let filler = self.table.first().copied().unwrap_or(wave);
            self.table.resize(at + 1, filler);
        }
        self.table[at] = wave;
    }
}

fn is_generator(region: &Region) -> bool {
    matches!(region.patch.kind, PSG_KIND | NOISE_KIND)
}

fn region_of(
    instruments: &Instruments,
    waves: &mut Waves,
    program: u16,
    key: u8,
    name: impl FnOnce(u16) -> Option<u16>,
) -> Option<Region> {
    let patch = instruments.resolve(program, key)?;
    let mut region = Region {
        low_key: key,
        high_key: key,
        patch,
    };
    if !is_generator(&region)
        && let Some(wave) = waves.keep(instruments, patch.wave)
    {
        region.patch.wave = name(patch.wave)?;
        waves.place(region.patch.wave, wave);
    }
    Some(region)
}

fn summary_of(song: &Song, player: u8, voice_priority: u8) -> Summary {
    Summary {
        volume: song.player.volume,
        voice_priority,
        voices: song.player.voices,
        player,
        ..Summary::default()
    }
}

fn encode(
    summary: Summary,
    programs: Vec<Vec<Region>>,
    waves: Waves,
    bytecode: &[u8],
) -> Option<PreparedSequence> {
    PreparedSequence::encode(&SequenceParts {
        summary,
        programs,
        waves: waves.table,
        samples: waves.samples,
        bytecode,
    })
}

pub fn prepare(
    song: &Song,
    step: u64,
    instruments: &Instruments,
    names: &mut VoiceNames,
) -> Result<Option<PreparedSequence>, CompileError> {
    let mut used = UsedPrograms::default();
    let bytecode = compile(song, step, &mut used)?;
    let mut programs = vec![Vec::new(); used.used.len()];
    let mut waves = Waves::default();
    let keys: BTreeMap<u32, BTreeSet<u8>> = song
        .tracks
        .iter()
        .map(|track| (track.id, keys_of(track)))
        .collect();
    for ((track, program), at) in used.used {
        let keys = keys.get(&track).into_iter().flatten();
        let regions = keys.filter_map(|&key| {
            let name = |wave| names.index(VoiceName { track, key }, wave);
            region_of(instruments, &mut waves, program, key, name)
        });
        programs[usize::from(at)] = regions.collect();
    }
    let summary = summary_of(song, 0, song.player.voice_priority);
    Ok(encode(summary, programs, waves, &bytecode))
}

const fn shortened(name: Name, value: Value) -> Value {
    match (name, value) {
        (Name::Release, Value::Fixed(..SLOWEST_PREVIEW_RELEASE)) => {
            Value::Fixed(SLOWEST_PREVIEW_RELEASE)
        }
        _ => value,
    }
}

pub fn preview(
    song: &Song,
    track: &Track,
    step: u64,
    (slot, key, velocity): (u8, u8, u8),
    instruments: &Instruments,
) -> Result<Option<PreparedSequence>, CompileError> {
    let mut chase = Chase::of(track, place_of(track, step + 1));
    let program = match chase.get(Name::Program) {
        Some(Value::Fixed(program)) => program as u16,
        _ => track.program(),
    };
    let sounding = chase.sounding_key(key);
    let note = Kind::Note(Note {
        key,
        velocity,
        length: PREVIEW_STEPS,
    });
    let program_zero = Kind::Setting {
        name: Name::Program,
        value: Value::Fixed(0),
    };
    let event = |kind| Event { id: 0, at: 0, kind };
    chase.apply(&event(program_zero));
    let settings = chase.of_the_track();
    let settings = settings.map(|(name, value)| {
        let value = shortened(name, value);
        event(Kind::Setting { name, value })
    });
    let mut held = track.clone();
    held.events = settings.chain([event(note)]).collect();
    held.head.muted = false;
    held.head.solo = true;
    held.head.steps = PREVIEW_STEPS;
    let mut alone = Song::new(String::new(), song.bank, song.player);
    alone.tracks.push(held);
    let bytecode = compile(&alone, 0, &mut crate::compile::OwnPrograms)?;
    let mut waves = Waves::default();
    let mut region = region_of(instruments, &mut waves, program, sounding, |_| {
        Some(slot.into())
    });
    if let Some(region) = &mut region {
        let release = i32::from(region.patch.release) % NOT_IMPOSED;
        region.patch.release = release.max(SLOWEST_PREVIEW_RELEASE) as u8;
    }
    let summary = summary_of(song, FIRST_PREVIEW_PLAYER + slot, PREVIEW_PRIORITY);
    let programs = vec![region.into_iter().collect()];
    Ok(encode(summary, programs, waves, &bytecode))
}
