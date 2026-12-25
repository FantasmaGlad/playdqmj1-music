use std::cmp::Reverse;
use std::collections::VecDeque;

use playdqmj1_audio::driver::CHANNELS;

use crate::chase::Chase;
use crate::pace::Pace;
use crate::setting::{NOT_IMPOSED, Name, Value};
use crate::song::{Event, MAX_EVENTS, Note, Song, Track};

const PITCH_PER_KEY: i32 = 64;
const SLIDE_SHIFT: u32 = 11;
const FIRST_SLIDE_KEY: i32 = 60;

const LAUNCHED: [(Name, i32); 9] = [
    (Name::Program, 0),
    (Name::Transpose, 0),
    (Name::Priority, 64),
    (Name::Attack, NOT_IMPOSED),
    (Name::Decay, NOT_IMPOSED),
    (Name::Sustain, NOT_IMPOSED),
    (Name::Release, NOT_IMPOSED),
    (Name::PortamentoTime, 0),
    (Name::Sweep, 0),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Launch([Value; LAUNCHED.len()]);

impl Default for Launch {
    fn default() -> Self {
        Self(LAUNCHED.map(|(_, missing)| Value::Fixed(missing)))
    }
}

impl Launch {
    fn of(chase: &Chase) -> Self {
        Self(LAUNCHED.map(|(name, missing)| chase.get(name).unwrap_or(Value::Fixed(missing))))
    }

    pub fn settings(self) -> impl Iterator<Item = (Name, Value)> {
        LAUNCHED.into_iter().map(|(name, _)| name).zip(self.0)
    }

    fn fixed(self, name: Name) -> Option<i32> {
        match self.settings().find(|(known, _)| *known == name)?.1 {
            Value::Fixed(value) => Some(value),
            Value::Drawn { .. } => None,
        }
    }

    #[must_use]
    pub fn with(mut self, name: Name, value: i32) -> Self {
        for ((known, _), kept) in LAUNCHED.iter().zip(&mut self.0) {
            if *known == name {
                *kept = Value::Fixed(value);
            }
        }
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sounding {
    pub note: Note,
    pub key: u8,
    pub launch: Launch,
    pub is_tied: bool,
    started: u64,
    slides_from: i32,
    slides_by_step: bool,
}

fn slide_of(chase: &Chase, launch: Launch, key: u8) -> i32 {
    let is_on = chase.get(Name::Portamento) == Some(Value::Fixed(1));
    let keys = match chase.get(Name::PortamentoKey) {
        Some(Value::Fixed(from)) if is_on => from - i32::from(key),
        None if is_on => FIRST_SLIDE_KEY - i32::from(key),
        _ => 0,
    };
    let is_known = launch.fixed(Name::PortamentoTime).is_some();
    let sweep = launch.fixed(Name::Sweep).filter(|_| is_known);
    sweep.map_or(0, |sweep| i32::from((sweep + keys * PITCH_PER_KEY) as i16))
}

impl Sounding {
    fn of(chase: &Chase, note: Note, started: u64) -> Self {
        let (key, launch) = (chase.sounding_key(note.key), Launch::of(chase));
        Self {
            note,
            key,
            launch,
            is_tied: chase.get(Name::Tie) == Some(Value::Fixed(1)),
            started,
            slides_from: slide_of(chase, launch, key),
            slides_by_step: launch.fixed(Name::PortamentoTime) == Some(0),
        }
    }

    const fn lasts_after(&self, step: u64) -> bool {
        self.started + self.note.length as u64 > step
    }

    fn slide_left(&self, song: &Song, step: u64) -> i32 {
        if self.slides_from == 0 {
            return 0;
        }
        let time = self.launch.fixed(Name::PortamentoTime).unwrap_or(0);
        let length = if time == 0 {
            u64::from(self.note.length)
        } else {
            let speed = time.unsigned_abs().pow(2);
            u64::from((speed * self.slides_from.unsigned_abs()) >> SLIDE_SHIFT)
        };
        let passed = if self.slides_by_step {
            step - self.started
        } else {
            let passed = Pace::new(song, self.started).tick_within(step, length);
            passed.unwrap_or(u64::MAX)
        };
        let left = length.saturating_sub(passed).cast_signed();
        (i64::from(self.slides_from) * left / length.max(1).cast_signed()) as i32
    }

    fn resumed(self, song: &Song, step: u64) -> Self {
        let end = self.started + u64::from(self.note.length);
        Self {
            launch: self.launch.with(Name::Sweep, self.slide_left(song, step)),
            note: Note {
                length: end.saturating_sub(step).max(1) as u32,
                ..self.note
            },
            ..self
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Listener {
    chase: Chase,
    found: VecDeque<Sounding>,
    heard: u64,
    turn: u64,
    next: usize,
}

impl Listener {
    pub fn listen(&mut self, track: &Track, before: u64) {
        if before < self.heard {
            *self = Self::default();
        }
        self.heard = before;
        let Some(index) = track.loop_index() else {
            self.read(track, 0, before);
            return;
        };
        let start = u64::from(track.events[index].at);
        let len = (u64::from(track.head.steps) - start).max(1);
        while self.read(track, self.turn * len, before) && start + (self.turn + 1) * len < before {
            let last = (before - start) / len;
            let heard = turns_heard(&track.events[index + 1..], len);
            self.turn = last.saturating_sub(heard).max(self.turn + 1);
            self.next = index + 1;
        }
    }

    fn read(&mut self, track: &Track, shift: u64, before: u64) -> bool {
        while let Some(event) = track.events.get(self.next) {
            let at = u64::from(event.at) + shift;
            if at >= before {
                return false;
            }
            if let Some(note) = event.note() {
                self.launch(Sounding::of(&self.chase, note, at));
            }
            if matches!(event.setting(), Some((Name::Tie, _))) {
                self.found.clear();
            }
            self.chase.apply(event);
            self.next += 1;
        }
        true
    }

    fn launch(&mut self, mut sounding: Sounding) {
        if sounding.is_tied {
            let mut before = self.found.iter();
            sounding.slides_by_step |= before.any(|before| before.slides_by_step);
            self.found.truncate(1);
            if let Some(first) = self.found.front_mut()
                && sounding.slides_by_step
            {
                first.launch = first.launch.with(Name::PortamentoTime, 0);
            }
        } else {
            self.found
                .retain(|before| before.lasts_after(sounding.started));
            if self.found.len() == CHANNELS {
                self.found.pop_front();
            }
        }
        self.found.push_back(sounding);
    }

    pub const fn chase(&self) -> &Chase {
        &self.chase
    }

    fn sounding(&self, track: &Track, after: u64) -> impl Iterator<Item = &Sounding> {
        let goes_on = track.loop_index().is_some() || after < u64::from(track.head.steps);
        let found = self.found.iter().filter(move |_| goes_on);
        found.filter(move |sounding| sounding.is_tied || sounding.lasts_after(after))
    }

    pub fn keys(&self, track: &Track, step: u64) -> Vec<(u16, u8)> {
        let found: Vec<&Sounding> = self.sounding(track, step).collect();
        let program = |its: &Sounding| its.launch.fixed(Name::Program).unwrap_or(0) as u16;
        match found.as_slice() {
            [first, .., last] if last.is_tied => vec![(program(first), last.key)],
            found => found.iter().map(|its| (program(its), its.key)).collect(),
        }
    }
}

fn turns_heard(body: &[Event], len: u64) -> u64 {
    let notes = body.iter().filter_map(Event::note);
    let longest = notes.map(|note| u64::from(note.length)).max().unwrap_or(0);
    let most = (MAX_EVENTS / body.len().max(1)).clamp(1, CHANNELS);
    (longest / len + 1).min(most as u64)
}

pub fn keys_at(track: &Track, step: u64) -> Vec<(u16, u8)> {
    let mut listener = Listener::default();
    listener.listen(track, step + 1);
    listener.keys(track, step)
}

pub fn resumed(song: &Song, step: u64) -> Vec<(u32, Sounding)> {
    let heard = song.tracks.iter().filter(|track| song.is_heard(track));
    let mut found: Vec<(u32, Sounding)> = heard
        .flat_map(|track| {
            let mut listener = Listener::default();
            listener.listen(track, step);
            let sounding: Vec<Sounding> = listener.sounding(track, step).copied().collect();
            sounding.into_iter().map(|sounding| (track.id, sounding))
        })
        .collect();
    let voices = song.player.voices.count_ones() as usize;
    if found.len() > voices {
        found.sort_by_key(|(_, sounding)| Reverse(sounding.started));
        found.truncate(voices);
        found.reverse();
    }
    for (_, sounding) in &mut found {
        *sounding = sounding.resumed(song, step);
    }
    found
}
