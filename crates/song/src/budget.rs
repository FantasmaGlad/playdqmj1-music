mod plan;

use std::collections::BTreeSet;
use std::sync::Arc;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::driver::tables::LINEAR_DB;
use playdqmj1_audio::driver::{CHANNELS, Driver, RegisterWrite, Registers, Setup};
use playdqmj1_audio::prepared::{LEAD, SequenceParts, Summary, TAIL};
use playdqmj1_audio::sounds::Sounds;

use crate::bank::{InstrumentKind, Instruments};
use crate::compile::{CompileError, OwnPrograms, compile};
use crate::pace::Pace;
use crate::repeat::{MOST_PLAYED, count_played};
use crate::song::{Song, Track};
use plan::{Plan, Planned, Read, Trace};

const MOST_TICKS: u64 = 115_200;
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

    fn plays(&mut self, note: &Planned, registers: &Registers) -> bool {
        match note.trace {
            Trace::Start(mark) => {
                let place = self.marks.iter().position(|started| *started == mark);
                place.map(|place| self.marks.swap_remove(place)).is_some()
            }
            Trace::Held(pan) => {
                let mut channels = registers.channels().iter();
                channels.any(|channel| channel.is_busy() && channel.pan() == pan)
            }
        }
    }
}

fn common_multiple(a: u64, b: u64) -> u64 {
    let (mut divisor, mut rest) = (a, b);
    while rest > 0 {
        (divisor, rest) = (rest, divisor % rest);
    }
    (a / divisor).saturating_mul(b)
}

fn steps_past_the_end(track: &Track) -> u64 {
    let ends = track.notes().map(|(event, note)| event.at + note.length);
    ends.max()
        .unwrap_or(0)
        .saturating_sub(track.head.steps)
        .into()
}

fn until_the_loops_repeat(song: &Song) -> u32 {
    let tracks = song.tracks.iter();
    let turns = tracks.filter_map(|track| Some(track.head.steps - track.loop_start()?));
    let turns = turns.filter(|&turn| turn > 0).map(u64::from);
    let Some(cycle) = turns.reduce(common_multiple) else {
        return song.steps();
    };
    let held = song.tracks.iter().map(steps_past_the_end).max();
    let cycles = 1 + held.unwrap_or(0).div_ceil(cycle);
    let last = u64::from(song.steps()).saturating_add(cycle.saturating_mul(cycles));
    u32::try_from(last).unwrap_or(u32::MAX)
}

fn last_checked(song: &Song, steps: u32) -> (u64, bool) {
    let last = Pace::new(song, 0).tick_within(steps.into(), MOST_TICKS);
    let tracks = song.tracks.iter();
    let played: u64 = tracks.map(|track| count_played(track, steps)).sum();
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
    let steps = until_the_loops_repeat(song);
    let (last, is_shortened) = last_checked(song, steps);
    let (mut plan, laid) = Plan::new(song, instruments, steps, last);
    let bytecode = compile(&laid, 0, &mut plan)?;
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
            let note = &plan.notes[read.note];
            if !starts.plays(note, driver.registers())
                && let Some(sound) = note.sound
                && known.insert(note.id)
            {
                found.lost.push(Lost {
                    track: note.track,
                    note: note.id,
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
