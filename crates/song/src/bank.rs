use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::prepared::{
    LEAD, NO_WAVE, NOISE_KIND, PSG_KIND, Region, SequenceParts, Summary, Wave,
};
use playdqmj1_core::formats::audio::sbnk::NotePatch;

use crate::song::HIGHEST_KEY;

pub const SQUARE_DUTIES: u16 = 8;
const MIDDLE_KEY: u8 = 60;
const CENTRE: u8 = 64;
const FULL: u8 = 127;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstrumentKind {
    Wave,
    Square,
    Noise,
    Drums,
    Split,
}

impl InstrumentKind {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Wave => "wave",
            Self::Square => "square",
            Self::Noise => "noise",
            Self::Drums => "drums",
            Self::Split => "split",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Instrument {
    pub program: u16,
    pub kind: InstrumentKind,
    pub low_key: u8,
    pub high_key: u8,
}

#[derive(Debug, Clone, Default)]
pub struct Instruments {
    programs: Vec<Vec<Region>>,
    waves: Vec<Wave>,
    samples: Vec<i16>,
}

const fn generator(kind: u8, duty: u16) -> Region {
    Region {
        low_key: 0,
        high_key: HIGHEST_KEY,
        patch: NotePatch {
            kind,
            wave: duty,
            wave_archive: 0,
            base_key: MIDDLE_KEY,
            attack: FULL,
            decay: FULL,
            sustain: FULL,
            release: FULL,
            pan: CENTRE,
        },
    }
}

impl Instruments {
    pub fn console() -> Self {
        let squares = (0..SQUARE_DUTIES).map(|duty| vec![generator(PSG_KIND, duty)]);
        Self {
            programs: squares.chain([vec![generator(NOISE_KIND, 0)]]).collect(),
            ..Self::default()
        }
    }

    pub fn of(sequence: &PreparedSequence, programs: usize) -> Self {
        let samples = sequence.samples().iter();
        Self {
            programs: (0..programs)
                .map(|program| {
                    u16::try_from(program).map_or_else(|_| Vec::new(), |p| regions(sequence, p))
                })
                .collect(),
            waves: (0..NO_WAVE)
                .map_while(|index| sequence.wave(index))
                .collect(),
            samples: samples.map(|sample| i16::from_le_bytes(*sample)).collect(),
        }
    }

    pub fn list(&self) -> impl Iterator<Item = Instrument> {
        let programs = self.programs.iter().enumerate();
        programs.filter_map(|(program, regions)| {
            Some(Instrument {
                program: u16::try_from(program).ok()?,
                kind: kind_of(regions)?,
                low_key: regions.first()?.low_key,
                high_key: regions.last()?.high_key,
            })
        })
    }

    pub fn resolve(&self, program: u16, key: u8) -> Option<NotePatch> {
        let regions = self.programs.get(usize::from(program))?;
        let holds = |region: &&Region| (region.low_key..=region.high_key).contains(&key);
        regions.iter().find(holds).map(|region| region.patch)
    }

    pub fn wave(&self, index: u16) -> Option<&Wave> {
        self.waves.get(usize::from(index))
    }

    pub fn whole(&self, summary: Summary, bytecode: &[u8]) -> Option<PreparedSequence> {
        PreparedSequence::encode(&SequenceParts {
            summary,
            programs: self.programs.clone(),
            waves: self.waves.clone(),
            samples: self.samples.clone(),
            bytecode,
        })
    }

    pub fn guarded(&self, wave: &Wave) -> Option<&[i16]> {
        let start = (wave.start as usize).checked_sub(LEAD)?;
        let end = wave.start as usize + wave.len() + playdqmj1_audio::prepared::TAIL;
        self.samples.get(start..end)
    }
}

fn regions(sequence: &PreparedSequence, program: u16) -> Vec<Region> {
    let mut regions: Vec<Region> = Vec::new();
    for key in 0..=HIGHEST_KEY {
        let Some(patch) = sequence.resolve(program, key) else {
            continue;
        };
        match regions.last_mut() {
            Some(last) if last.high_key + 1 == key && last.patch == patch => last.high_key = key,
            _ => regions.push(Region {
                low_key: key,
                high_key: key,
                patch,
            }),
        }
    }
    regions
}

fn kind_of(regions: &[Region]) -> Option<InstrumentKind> {
    let kind = |region: &Region| match region.patch.kind {
        PSG_KIND => InstrumentKind::Square,
        NOISE_KIND => InstrumentKind::Noise,
        _ => InstrumentKind::Wave,
    };
    let is_one_key = |region: &Region| region.low_key == region.high_key;
    match regions {
        [] => None,
        [only] => Some(kind(only)),
        several if several.iter().all(is_one_key) => Some(InstrumentKind::Drums),
        _ => Some(InstrumentKind::Split),
    }
}
