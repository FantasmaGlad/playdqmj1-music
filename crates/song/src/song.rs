use playdqmj1_audio::prepared::Summary;
use playdqmj1_core::nds::Region;

use crate::setting::{Name, Value};

pub const STEPS_PER_QUARTER: u32 = 48;
pub const MAX_TRACKS: usize = 16;
pub const MAX_EVENTS: usize = 65_536;
pub const MAX_STEPS: u32 = 1 << 20;
pub const MAX_NAME: usize = 64;
pub const HIGHEST_KEY: u8 = 127;
pub const LOUDEST: u8 = 127;

pub fn is_name(name: &str) -> bool {
    name.chars().count() <= MAX_NAME && !name.chars().any(char::is_control)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bank {
    Console,
    Rom {
        region: Region,
        id: u16,
        sequence: Option<u16>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Player {
    pub volume: u8,
    pub voice_priority: u8,
    pub voices: u16,
}

impl Default for Player {
    fn default() -> Self {
        Self {
            volume: 127,
            voice_priority: 64,
            voices: u16::MAX,
        }
    }
}

impl Player {
    pub const fn of(summary: &Summary) -> Self {
        Self {
            volume: summary.volume,
            voice_priority: summary.voice_priority,
            voices: match summary.voices {
                0 => u16::MAX,
                voices => voices,
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Note {
    pub key: u8,
    pub velocity: u8,
    pub length: u32,
}

impl Note {
    pub const fn is_valid(&self) -> bool {
        self.key <= HIGHEST_KEY
            && self.velocity <= LOUDEST
            && self.length >= 1
            && self.length <= MAX_STEPS
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Note(Note),
    Setting { name: Name, value: Value },
    Loop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Event {
    pub id: u32,
    pub at: u32,
    pub kind: Kind,
}

impl Event {
    pub const fn note(&self) -> Option<Note> {
        match self.kind {
            Kind::Note(note) => Some(note),
            _ => None,
        }
    }

    pub const fn setting(&self) -> Option<(Name, Value)> {
        match self.kind {
            Kind::Setting { name, value } => Some((name, value)),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub name: String,
    pub muted: bool,
    pub solo: bool,
    pub steps: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Track {
    pub id: u32,
    pub head: Head,
    pub events: Vec<Event>,
}

impl Track {
    pub fn loop_index(&self) -> Option<usize> {
        self.events
            .iter()
            .position(|event| event.kind == Kind::Loop)
    }

    pub fn loop_start(&self) -> Option<u32> {
        self.loop_index().map(|index| self.events[index].at)
    }

    pub fn first_at(&self, at: u32) -> usize {
        self.events.partition_point(|event| event.at < at)
    }

    pub fn first_after(&self, at: u32) -> usize {
        self.events.partition_point(|event| event.at <= at)
    }

    pub fn notes(&self) -> impl Iterator<Item = (&Event, Note)> {
        self.events
            .iter()
            .filter_map(|event| Some((event, event.note()?)))
    }

    pub fn settings(&self) -> impl Iterator<Item = (&Event, Name, Value)> {
        self.events.iter().filter_map(|event| {
            let (name, value) = event.setting()?;
            Some((event, name, value))
        })
    }

    pub fn program_event(&self) -> Option<&Event> {
        let mut before_notes = self.events.iter().take_while(|e| e.note().is_none());
        before_notes.find(|event| matches!(event.setting(), Some((Name::Program, _))))
    }

    pub fn program(&self) -> u16 {
        match self.program_event().and_then(Event::setting) {
            Some((_, Value::Fixed(program))) => u16::try_from(program).unwrap_or(0),
            _ => 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Course {
    Ends(u32),
    Repeats { start: u32, end: u32, once: u32 },
}

impl Course {
    pub fn fold(self, step: u64) -> u32 {
        let folded = match self {
            Self::Repeats { start, end, .. } if step >= u64::from(end) => {
                let len = u64::from(end - start).max(1);
                u64::from(start) + (step - u64::from(end)) % len
            }
            Self::Repeats { .. } => step,
            Self::Ends(end) => step.min(u64::from(end)),
        };
        folded as u32
    }

    fn turn(self) -> Option<(u32, u32)> {
        match self {
            Self::Ends(_) => None,
            Self::Repeats { start, end, .. } => Some((start, end)),
        }
    }

    pub fn step_in(self, next: Self, step: u64) -> u64 {
        match self {
            Self::Repeats { once, .. } if step < u64::from(once) => step,
            Self::Repeats { .. } if self.turn() == next.turn() => step,
            Self::Ends(_) if self == next => step,
            _ => self.fold(step).into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Song {
    pub title: String,
    pub bank: Bank,
    pub player: Player,
    pub tracks: Vec<Track>,
    pub(crate) next_id: u32,
}

impl Song {
    pub fn new(title: String, bank: Bank, player: Player) -> Self {
        Self {
            title,
            bank,
            player,
            tracks: Vec::new(),
            next_id: 1,
        }
    }

    pub fn take_id(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        id
    }

    pub fn track(&self, id: u32) -> Option<&Track> {
        self.tracks.iter().find(|track| track.id == id)
    }

    pub fn track_index(&self, id: u32) -> Option<usize> {
        self.tracks.iter().position(|track| track.id == id)
    }

    pub fn events(&self) -> usize {
        self.tracks.iter().map(|track| track.events.len()).sum()
    }

    pub fn steps(&self) -> u32 {
        self.tracks
            .iter()
            .map(|track| track.head.steps)
            .max()
            .unwrap_or(0)
    }

    pub fn is_heard(&self, track: &Track) -> bool {
        let solo = self.tracks.iter().any(|track| track.head.solo);
        if solo {
            track.head.solo
        } else {
            !track.head.muted
        }
    }

    pub fn repeated(&self) -> Option<(u32, u32)> {
        let looped = self.tracks.iter().filter_map(|track| {
            let start = track.loop_start()?;
            Some((track.head.steps, start))
        });
        looped
            .max_by_key(|&(steps, start)| (steps, core::cmp::Reverse(start)))
            .map(|(steps, start)| (start, steps))
    }

    pub fn course(&self) -> Course {
        let Some((start, end)) = self.repeated() else {
            return Course::Ends(self.steps());
        };
        let once = self.tracks.iter().filter(|its| its.loop_index().is_none());
        let once = once.map(|track| track.head.steps).max().unwrap_or(0);
        Course::Repeats { start, end, once }
    }

    pub fn fold(&self, step: u64) -> u32 {
        self.course().fold(step)
    }
}
