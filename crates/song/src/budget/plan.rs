use playdqmj1_audio::prepared::{LEAD, Region, Wave};

use crate::bank::{InstrumentKind, Instruments, sound_of};
use crate::chase::Chase;
use crate::compile::Programs;
use crate::pace::Pace;
use crate::repeat::played;
use crate::setting::{Name, Value};
use crate::song::{Event, HIGHEST_KEY, Kind, MAX_TRACKS, Song, Track};

const MOST_NOTES: usize = 65_000;
const MARKS: usize = 128 - MAX_TRACKS;
const CENTRE: u8 = 64;
const PITCH_TARGET: i32 = 0;
const PAN_TARGET: i32 = 2;
const TIED: Value = Value::Fixed(1);

#[derive(Debug, Clone, Copy)]
pub struct Read {
    pub tick: u64,
    rank: usize,
    order: usize,
    pub note: usize,
}

#[derive(Debug, Clone, Copy)]
pub enum Trace {
    Start(u8),
    Held(u8),
}

#[derive(Debug, Clone, Copy)]
pub struct Planned {
    pub track: u32,
    pub id: u32,
    pub sound: Option<InstrumentKind>,
    pub trace: Trace,
    mark: u16,
    program: u16,
    key: u8,
}

#[derive(Debug, Default)]
pub struct Plan {
    pub notes: Vec<Planned>,
    pub reads: Vec<Read>,
    pub programs: Vec<Vec<Region>>,
    pub waves: Vec<Wave>,
    pub longest: usize,
    pub truncated: bool,
}

impl Programs for Plan {
    fn program(&mut self, _: &Track, _: u16) -> u16 {
        0
    }

    fn of_note(&mut self, _: &Track, note: &Event) -> Option<u16> {
        Some(self.notes.get(note.id as usize).map_or(0, |its| its.mark))
    }

    fn keeps(&self, name: Name, _: Value) -> bool {
        name != Name::Program
    }
}

fn starts_otherwise_again(track: &Track, start: usize) -> bool {
    let mut chase = Chase::default();
    let mut after = |events: &[Event]| {
        for event in events {
            chase.apply(event);
        }
        [Name::Program, Name::Transpose, Name::Tie].map(|name| chase.get(name))
    };
    after(&track.events[..start]) != after(&track.events[start..])
}

fn without_pan(kind: Kind) -> Kind {
    match kind {
        Kind::Setting {
            name: name @ Name::ModulationTarget,
            value: Value::Fixed(PAN_TARGET),
        } => Kind::Setting {
            name,
            value: Value::Fixed(PITCH_TARGET),
        },
        kind => kind,
    }
}

const fn pan(at: u32, pan: u8) -> Event {
    let value = Value::Fixed(pan as i32);
    let name = Name::Pan;
    Event {
        id: 0,
        at,
        kind: Kind::Setting { name, value },
    }
}

fn planned(rank: u8, track: u32, (id, key): (u32, u8), chase: &Chase) -> Planned {
    let program = match chase.get(Name::Program) {
        Some(Value::Fixed(program)) => program as u16,
        _ => 0,
    };
    let is_tied = chase.get(Name::Tie) == Some(TIED);
    Planned {
        track,
        id,
        sound: None,
        trace: if is_tied {
            Trace::Held(rank)
        } else {
            Trace::Start(0)
        },
        mark: 0,
        program,
        key: chase.sounding_key(key),
    }
}

impl Plan {
    pub fn new(song: &Song, instruments: &Instruments, steps: u32, last: u64) -> (Self, Song) {
        let mut plan = Self {
            programs: vec![Vec::new()],
            ..Self::default()
        };
        let mut laid = Song::new(String::new(), song.bank, song.player);
        let tracks = (0..).zip(&song.tracks);
        laid.tracks = tracks.map(|(rank, track)| plan.lay(rank, track)).collect();
        let mut pace = Pace::new(song, 0);
        for (rank, track) in laid.tracks.iter().enumerate() {
            plan.schedule(&mut pace, rank, track, steps, last);
        }
        plan.reads
            .sort_by_key(|read| (read.tick, read.rank, read.order));
        plan.mark(&laid, instruments);
        (plan, laid)
    }

    fn lay(&mut self, rank: u8, track: &Track) -> Track {
        let again = track
            .loop_index()
            .filter(|&start| starts_otherwise_again(track, start));
        let turn = again.map_or(0, |start| track.head.steps - track.events[start].at);
        let first = track.events.iter().map(|event| (event, 0));
        let first = first.filter(|(event, _)| again.is_none() || event.kind != Kind::Loop);
        let second = again.map_or(&[][..], |start| &track.events[start..]);
        let mut laid = Track {
            id: track.id,
            head: track.head.clone(),
            events: Vec::with_capacity(track.events.len() + second.len()),
        };
        laid.head.steps += turn;
        let mut chase = Chase::default();
        for (event, later) in first.chain(second.iter().map(|event| (event, turn))) {
            let at = event.at + later;
            match event.kind {
                Kind::Note(note) => {
                    let id = self.notes.len() as u32;
                    self.notes
                        .push(planned(rank, track.id, (event.id, note.key), &chase));
                    let kind = Kind::Note(note);
                    laid.events.push(Event { id, at, kind });
                }
                Kind::Setting {
                    name: Name::Tie,
                    value,
                } => {
                    let held = if value == TIED { rank } else { CENTRE };
                    let tie = Event { at, ..*event };
                    laid.events.extend([pan(at, CENTRE), tie, pan(at, held)]);
                }
                Kind::Setting {
                    name: Name::Pan, ..
                } => {}
                kind => laid.events.push(Event {
                    at,
                    id: event.id,
                    kind: without_pan(kind),
                }),
            }
            chase.apply(event);
        }
        laid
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
                note: played.event.id as usize,
            });
        }
    }

    fn mark(&mut self, laid: &Song, instruments: &Instruments) {
        let read: Vec<_> = self.reads.iter().map(|its| (its.rank, its.note)).collect();
        for (rank, index) in read {
            let mark = self.programs.len();
            let note = &mut self.notes[index];
            if note.mark != 0 {
                continue;
            }
            note.mark = mark as u16;
            let mut place = CENTRE;
            if let Trace::Start(started) = &mut note.trace {
                place = (MAX_TRACKS + mark % MARKS) as u8;
                *started = place;
            }
            let note = *note;
            self.programs.push(Vec::new());
            if laid.is_heard(&laid.tracks[rank]) {
                self.notes[index].sound = self.give(&note, place, instruments);
            }
        }
    }

    fn give(
        &mut self,
        note: &Planned,
        pan: u8,
        instruments: &Instruments,
    ) -> Option<InstrumentKind> {
        let mut patch = instruments.resolve(note.program, note.key)?;
        let region = |patch| Region {
            low_key: 0,
            high_key: HIGHEST_KEY,
            patch,
        };
        patch.pan = pan;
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
        self.programs[usize::from(note.mark)] = vec![region(patch)];
        Some(sound_of(&patch))
    }
}
