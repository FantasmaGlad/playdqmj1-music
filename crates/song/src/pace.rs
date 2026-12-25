use playdqmj1_audio::driver::clock::{BUS_CLOCK_HZ, FRAME_CYCLES, TICK_CYCLES};

use crate::chase::player_settings;
use crate::setting::{Name, Value};
use crate::song::Song;

const COUNTS_PER_STEP: u64 = 240;
pub const DEFAULT_TEMPO: i32 = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Change {
    step: u64,
    rank: usize,
    order: usize,
    tempo: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TempoTrack {
    changes: Vec<Change>,
    repeated: usize,
    len: Option<u64>,
}

impl TempoTrack {
    fn next(&self, index: usize) -> Option<Change> {
        if let Some(change) = self.changes.get(index) {
            return Some(*change);
        }
        let len = self.len?;
        let body = &self.changes[self.repeated..];
        let past = index - self.changes.len();
        let change = body.get(past.checked_rem(body.len())?)?;
        let turns = (past / body.len()) as u64 + 1;
        Some(Change {
            step: change.step + turns * len,
            ..*change
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Segment {
    tick: u64,
    done: u64,
    counter: u64,
    tempo: u64,
}

impl Segment {
    const fn done_after(&self, tick: u64) -> u64 {
        self.done + (self.counter + tick.saturating_sub(self.tick) * self.tempo) / COUNTS_PER_STEP
    }

    const fn tick_of(&self, step: u64) -> u64 {
        let wanted = (step + 1).saturating_sub(self.done) * COUNTS_PER_STEP;
        self.tick + wanted.saturating_sub(self.counter).div_ceil(self.tempo)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pace {
    tracks: Vec<TempoTrack>,
    next: Vec<usize>,
    segments: Vec<Segment>,
}

fn tempo_of(value: Value) -> u64 {
    match value {
        Value::Fixed(tempo) => u64::from(tempo.unsigned_abs()).max(1),
        Value::Drawn { .. } => u64::from(DEFAULT_TEMPO.unsigned_abs()),
    }
}

fn last_of_each_step(changes: impl Iterator<Item = Change>) -> Vec<Change> {
    let mut kept: Vec<Change> = Vec::new();
    for change in changes {
        match kept.last_mut() {
            Some(last) if last.step == change.step => *last = change,
            _ => kept.push(change),
        }
    }
    kept
}

fn tempo_tracks(song: &Song) -> Vec<TempoTrack> {
    let tracks = song.tracks.iter().enumerate();
    let tracks = tracks.map(|(rank, track)| {
        let start = track.loop_index();
        let is_tempo = |name: Name| name == Name::Tempo;
        let changes = track
            .events
            .iter()
            .enumerate()
            .filter_map(|(order, event)| {
                let (name, value) = event.setting()?;
                is_tempo(name).then(|| Change {
                    step: event.at.into(),
                    rank,
                    order,
                    tempo: tempo_of(value),
                })
            });
        let changes = last_of_each_step(changes);
        let repeated = changes.partition_point(|c| start.is_some_and(|start| c.order < start));
        let len = track
            .loop_start()
            .map(|start| u64::from(track.head.steps - start).max(1));
        TempoTrack {
            changes,
            repeated,
            len,
        }
    });
    tracks.filter(|track| !track.changes.is_empty()).collect()
}

impl Pace {
    pub fn new(song: &Song, start: u64) -> Self {
        let tracks = tempo_tracks(song);
        let next = tracks.iter().map(|track| first_from(track, start));
        let tempo = player_settings(song, start)
            .find(|(name, _)| *name == Name::Tempo)
            .map_or(Value::Fixed(DEFAULT_TEMPO), |(_, value)| value);
        Self {
            next: next.collect(),
            tracks,
            segments: vec![Segment {
                tick: 0,
                done: start,
                counter: COUNTS_PER_STEP,
                tempo: tempo_of(tempo),
            }],
        }
    }

    fn last(&self) -> Segment {
        self.segments[self.segments.len() - 1]
    }

    fn next_change(&self) -> Option<(usize, Change)> {
        let next = self.tracks.iter().zip(&self.next).enumerate();
        next.filter_map(|(at, (track, &index))| Some((at, track.next(index)?)))
            .min_by_key(|(_, change)| *change)
    }

    fn extend(&mut self) -> bool {
        let Some((at, first)) = self.next_change() else {
            return false;
        };
        let last = self.last();
        let tick = last.tick_of(first.step).max(last.tick);
        let done = last.done_after(tick);
        let mut tempo = first.tempo;
        self.next[at] += 1;
        while let Some((at, change)) = self.next_change().filter(|(_, c)| c.step < done) {
            tempo = change.tempo;
            self.next[at] += 1;
        }
        let counted = last.counter + (tick - last.tick) * last.tempo;
        self.segments.push(Segment {
            tick: tick + 1,
            done,
            counter: counted % COUNTS_PER_STEP + tempo,
            tempo,
        });
        true
    }

    fn index(&self, is_past: impl Fn(&Segment) -> bool) -> usize {
        let after = self.segments.partition_point(|segment| !is_past(segment));
        after.max(1) - 1
    }

    pub fn forget_before(&mut self, ticks: u64) {
        let known = self.index(|segment| segment.tick >= ticks);
        self.segments.drain(..known);
    }

    fn segment(&mut self, is_past: impl Fn(&Segment) -> bool) -> Segment {
        while !is_past(&self.last()) && self.extend() {}
        self.segments[self.index(is_past)]
    }

    pub fn steps_after(&mut self, ticks: u64) -> u64 {
        let Some(tick) = ticks.checked_sub(1) else {
            return self.segments[0].done;
        };
        self.segment(|segment| segment.tick > tick).done_after(tick)
    }

    pub fn tick_within(&mut self, step: u64, most: u64) -> Option<u64> {
        while self.last().done <= step {
            if self.last().tick > most {
                return None;
            }
            if !self.extend() {
                break;
            }
        }
        Some(self.tick_of(step)).filter(|tick| *tick <= most)
    }

    pub fn tick_of(&mut self, step: u64) -> u64 {
        self.segment(|segment| segment.done > step).tick_of(step)
    }
}

fn first_from(track: &TempoTrack, step: u64) -> usize {
    let mut index = 0;
    if let Some(len) = track.len
        && let Some(last) = track.changes.last()
        && track.changes.len() > track.repeated
        && step > last.step
    {
        let turns = ((step - last.step) / len).saturating_sub(1);
        index = track.changes.len() + turns as usize * (track.changes.len() - track.repeated);
    }
    while track.next(index).is_some_and(|change| change.step < step) {
        index += 1;
    }
    index
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FrameClock {
    sample_rate: u32,
}

impl FrameClock {
    pub const fn new(sample_rate: u32) -> Self {
        Self { sample_rate }
    }

    fn time_of(frames: u64) -> Option<u128> {
        let last = frames.checked_sub(1)?;
        Some(u128::from(last) * u128::from(BUS_CLOCK_HZ))
    }

    fn unit(self, cycles: u32) -> u128 {
        u128::from(cycles) * u128::from(self.sample_rate.max(1))
    }

    fn first_tick(self, started: u64) -> u128 {
        let frame = self.unit(FRAME_CYCLES);
        let start = Self::time_of(started).map_or(0, |time| (time / frame + 1) * frame);
        start.div_ceil(self.unit(TICK_CYCLES))
    }

    pub fn ticks(self, started: u64, frames: u64) -> u64 {
        let ticks = Self::time_of(frames).map_or(0, |time| time / self.unit(TICK_CYCLES) + 1);
        ticks.saturating_sub(self.first_tick(started)) as u64
    }
}

const CLOSE_GAME_FRAMES: u128 = 4;

impl FrameClock {
    pub fn starting_frame(self, after: u64) -> u64 {
        let (frame, tick) = (self.unit(FRAME_CYCLES), self.unit(TICK_CYCLES));
        let bus = u128::from(BUS_CLOCK_HZ);
        let first = (u128::from(after) * bus).div_ceil(frame);
        let frames = (first..first + CLOSE_GAME_FRAMES).map(|index| index * frame);
        let wait = |time: &u128| time.div_ceil(tick) * tick - time;
        let best = frames.min_by_key(wait).unwrap_or(0);
        best.div_ceil(bus) as u64
    }
}

pub fn ticks_within(seconds: u32) -> u64 {
    u64::from(seconds) * u64::from(BUS_CLOCK_HZ) / u64::from(TICK_CYCLES)
}

pub fn seconds_of(ticks: u64) -> f64 {
    ticks as f64 * f64::from(TICK_CYCLES) / f64::from(BUS_CLOCK_HZ)
}
