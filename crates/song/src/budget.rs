use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::driver::tables::LINEAR_DB;
use playdqmj1_audio::driver::{CHANNELS, Driver, RegisterWrite, Setup};
use playdqmj1_audio::prepared::{LEAD, Region, SequenceParts, Summary, TAIL, Wave};
use playdqmj1_audio::sounds::Sounds;

use crate::bank::{InstrumentKind, Instruments, sound_of};
use crate::chase::Chase;
use crate::compile::{CompileError, OwnPrograms, Programs, compile};
use crate::pace::Pace;
use crate::repeat::{MOST_PLAYED, count_played, played};
use crate::setting::{Name, Value};
use crate::song::{Event, HIGHEST_KEY, Song, Track};

const MOST_TICKS: u64 = 115_200;
const MOST_NOTES: usize = 65_000;
const MARKS: usize = 128;
const PAN_TARGET: i32 = 2;
const CONTROL_SIZE: u8 = 4;
const GATE_OFFSET: u16 = 3;
const CHANNEL_STRIDE: u16 = 16;
const BUSY_GATE: u32 = 0x80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Lost {
    pub track: u32,
    pub note: u32,
    pub sound: InstrumentKind,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Budget {
    pub voices_peak: usize,
    pub voices_limit: u32,
    pub lost: Vec<Lost>,
    pub bytecode_bytes: usize,
    pub truncated: bool,
    pub halted: bool,
}

#[derive(Debug, Clone, Copy)]
struct Read {
    tick: u64,
    rank: usize,
    order: usize,
    track: u32,
    note: u32,
}

#[derive(Debug, Default)]
struct Plan {
    reads: Vec<Read>,
    marks: BTreeMap<u32, u16>,
    programs: Vec<Vec<Region>>,
    waves: Vec<Wave>,
    longest: usize,
    can_be_lost: BTreeMap<u32, InstrumentKind>,
    truncated: bool,
}

impl Programs for Plan {
    fn program(&mut self, _: &Track, _: u16) -> u16 {
        0
    }

    fn of_note(&mut self, _: &Track, note: &Event) -> Option<u16> {
        Some(self.marks.get(&note.id).copied().unwrap_or(0))
    }

    fn keeps(&self, name: Name, value: Value) -> bool {
        match name {
            Name::Pan | Name::Program => false,
            Name::ModulationTarget => value != Value::Fixed(PAN_TARGET),
            _ => true,
        }
    }
}

impl Plan {
    fn new(song: &Song, instruments: &Instruments, last: u64) -> Self {
        let mut plan = Self {
            programs: vec![Vec::new()],
            ..Self::default()
        };
        let mut pace = Pace::new(song, 0);
        for (rank, track) in song.tracks.iter().enumerate() {
            plan.schedule(&mut pace, rank, track, song.steps(), last);
        }
        plan.reads
            .sort_by_key(|read| (read.tick, read.rank, read.order));
        for read in &plan.reads {
            let next = plan.marks.len() as u16 + 1;
            plan.marks.entry(read.note).or_insert(next);
        }
        plan.programs.resize(plan.marks.len() + 1, Vec::new());
        for track in song.tracks.iter().filter(|track| song.is_heard(track)) {
            plan.instruments_of(track, instruments);
        }
        plan
    }

    fn schedule(&mut self, pace: &mut Pace, rank: usize, track: &Track, steps: u32, last: u64) {
        let end = pace.steps_after(last + 1).min(u64::from(steps) + 1);
        let played = played(track, steps).take_while(|played| played.at < end);
        for played in played.filter(|played| played.event.note().is_some()) {
            if self.reads.len() >= MOST_NOTES {
                self.truncated = true;
                return;
            }
            self.reads.push(Read {
                tick: pace.tick_of(played.at),
                rank,
                order: played.order,
                track: track.id,
                note: played.event.id,
            });
        }
    }

    fn instruments_of(&mut self, track: &Track, instruments: &Instruments) {
        let mut chase = Chase::default();
        for event in &track.events {
            if let Some(note) = event.note()
                && let Some(&mark) = self.marks.get(&event.id)
            {
                let program = match chase.get(Name::Program) {
                    Some(Value::Fixed(program)) => program as u16,
                    _ => 0,
                };
                let key = chase.sounding_key(note.key);
                let tied = chase.get(Name::Tie) == Some(Value::Fixed(1));
                if let Some(sound) = self.give(mark, program, key, instruments)
                    && !tied
                {
                    self.can_be_lost.insert(event.id, sound);
                }
            }
            chase.apply(event);
        }
    }

    fn give(
        &mut self,
        mark: u16,
        program: u16,
        key: u8,
        instruments: &Instruments,
    ) -> Option<InstrumentKind> {
        let mut patch = instruments.resolve(program, key)?;
        let region = |patch| Region {
            low_key: 0,
            high_key: HIGHEST_KEY,
            patch,
        };
        patch.pan = (usize::from(mark) % MARKS) as u8;
        if region(patch).is_wave() {
            let wave = instruments.wave(patch.wave)?;
            self.longest = self.longest.max(wave.len());
            let silent = Wave {
                start: LEAD as u32,
                ..*wave
            };
            let known = self.waves.iter().position(|known| *known == silent);
            patch.wave = known.unwrap_or_else(|| {
                self.waves.push(silent);
                self.waves.len() - 1
            }) as u16;
        }
        self.programs[usize::from(mark)] = vec![region(patch)];
        Some(sound_of(&patch))
    }
}

#[derive(Debug, Default)]
struct Starts {
    controls: [u32; CHANNELS],
    marks: Vec<u8>,
}

impl Starts {
    fn follow(&mut self, write: RegisterWrite) {
        let channel = usize::from(write.offset / CHANNEL_STRIDE) % CHANNELS;
        match (write.offset % CHANNEL_STRIDE, write.size) {
            (0, CONTROL_SIZE) => self.controls[channel] = write.value,
            (GATE_OFFSET, _) if write.value & BUSY_GATE != 0 => {
                self.marks.push((self.controls[channel] >> 16 & 0x7F) as u8);
            }
            _ => {}
        }
    }
}

fn last_checked(song: &Song) -> (u64, bool) {
    let last = Pace::new(song, 0).tick_within(song.steps().into(), MOST_TICKS);
    let tracks = song.tracks.iter();
    let played: u64 = tracks.map(|track| count_played(track, song.steps())).sum();
    let share = last.unwrap_or(MOST_TICKS) * MOST_PLAYED / played.max(MOST_PLAYED);
    (share, last.is_none() || played > MOST_PLAYED)
}

fn is_halted(summary: Summary, bytecode: &[u8], last: u64) -> bool {
    let parts = SequenceParts {
        summary,
        bytecode,
        ..SequenceParts::default()
    };
    let sequence = PreparedSequence::encode(&parts).and_then(playing);
    sequence.is_none_or(|(sounds, mut driver)| {
        (0..=last + 1).any(|_| {
            driver.tick(&sounds, &mut |_| {});
            driver.tally().halted_sequences > 0
        })
    })
}

pub fn budget(song: &Song, instruments: &Instruments) -> Result<Budget, CompileError> {
    let own = compile(song, 0, &mut OwnPrograms)?;
    let (last, is_shortened) = last_checked(song);
    let mut plan = Plan::new(song, instruments, last);
    let bytecode = compile(song, 0, &mut plan)?;
    let summary = Summary {
        volume: song.player.volume,
        voice_priority: song.player.voice_priority,
        voices: song.player.voices,
        ..Summary::default()
    };
    let samples = vec![0; LEAD + plan.longest + TAIL];
    let sequence = PreparedSequence::encode(&SequenceParts {
        summary,
        programs: core::mem::take(&mut plan.programs),
        waves: core::mem::take(&mut plan.waves),
        samples,
        bytecode: &bytecode,
    });
    let mut found = Budget {
        voices_limit: song.player.voices.count_ones(),
        bytecode_bytes: own.len(),
        truncated: is_shortened || plan.truncated || sequence.is_none(),
        halted: is_halted(summary, &own, last),
        ..Budget::default()
    };
    if let Some(sequence) = sequence {
        simulate(&plan, sequence, last, &mut found);
    }
    Ok(found)
}

fn playing(sequence: PreparedSequence) -> Option<(Sounds, Driver)> {
    let summary = sequence.summary();
    let (sequence, mut sounds, mut driver) = (Arc::new(sequence), Sounds::new(), Driver::new());
    let slot = sounds.insert(Arc::clone(&sequence))?;
    let setup = Setup {
        slot,
        voices: summary.voices,
        priority: summary.voice_priority,
    };
    driver.prepare(0, setup, &sequence);
    driver.attenuate(0, LINEAR_DB[usize::from(summary.volume & 0x7F)]);
    driver.start(0);
    Some((sounds, driver))
}

fn simulate(plan: &Plan, sequence: PreparedSequence, last: u64, found: &mut Budget) {
    let Some((sounds, mut driver)) = playing(sequence) else {
        found.truncated = true;
        return;
    };
    let mut starts = Starts::default();
    let mut waiting: &[Read] = &[];
    let mut left = plan.reads.as_slice();
    let mut known = BTreeSet::new();
    for tick in 0..=last + 1 {
        starts.marks.clear();
        driver.tick(&sounds, &mut |write| starts.follow(write));
        for read in waiting {
            let mark = plan.marks.get(&read.note).copied().unwrap_or(0);
            let mark = (usize::from(mark) % MARKS) as u8;
            if let Some(place) = starts.marks.iter().position(|started| *started == mark) {
                starts.marks.swap_remove(place);
            } else if let Some(&sound) = plan.can_be_lost.get(&read.note)
                && known.insert(read.note)
            {
                found.lost.push(Lost {
                    track: read.track,
                    note: read.note,
                    sound,
                });
            }
        }
        let read = left.partition_point(|read| read.tick <= tick);
        (waiting, left) = left.split_at(read);
        let busy = driver.registers().channels().iter();
        let busy = busy.filter(|channel| channel.is_busy()).count();
        found.voices_peak = found.voices_peak.max(busy);
    }
}
