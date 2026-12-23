use std::collections::BTreeMap;
use std::fmt;

use playdqmj1_core::formats::FormatError;
use playdqmj1_core::formats::audio::sseq::{Argument, Command, Control, Instruction, Script};

use crate::setting::{Name, Value};
use crate::song::{
    Event, Head, Kind, LOUDEST, MAX_EVENTS, MAX_STEPS, MAX_TRACKS, Note, Song, Track,
};

const STACK_DEPTH: usize = 3;
const MOST_INSTRUCTIONS: usize = MAX_EVENTS * 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenError {
    Format(FormatError),
    Unsupported { at: usize, what: &'static str },
    TooLarge,
}

impl fmt::Display for OpenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Format(err) => write!(f, "{err}"),
            Self::Unsupported { at, what } => write!(f, "the sequence has {what} at byte {at}"),
            Self::TooLarge => f.write_str("the sequence is longer than a song can be"),
        }
    }
}

impl std::error::Error for OpenError {}

impl From<FormatError> for OpenError {
    fn from(err: FormatError) -> Self {
        Self::Format(err)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Frame {
    cursor: usize,
    count: u8,
}

type Place = (usize, Vec<Frame>, bool);

#[derive(Debug, Clone, Copy)]
struct Seen {
    order: usize,
    events: usize,
    at: u32,
}

#[derive(Debug, Clone, Copy)]
struct Opening {
    rank: usize,
    cursor: usize,
    at: u32,
}

#[derive(Debug)]
struct Reader<'a> {
    bytecode: &'a [u8],
    rank: usize,
    cursor: usize,
    stack: Vec<Frame>,
    notes_wait: bool,
    at: u32,
    events: Vec<Event>,
    seen: BTreeMap<Place, Seen>,
    openings: Vec<Opening>,
    last_opening: Option<usize>,
}

#[derive(Debug)]
struct Unfolded {
    events: Vec<Event>,
    steps: u32,
    openings: Vec<Opening>,
}

impl Reader<'_> {
    const fn new(bytecode: &[u8], opening: Opening) -> Reader<'_> {
        Reader {
            bytecode,
            rank: opening.rank,
            cursor: opening.cursor,
            stack: Vec::new(),
            notes_wait: true,
            at: opening.at,
            events: Vec::new(),
            seen: BTreeMap::new(),
            openings: Vec::new(),
            last_opening: None,
        }
    }

    fn unfold(mut self, song: &mut Song, left: &mut usize) -> Result<Unfolded, OpenError> {
        loop {
            let place = (self.cursor, self.stack.clone(), self.notes_wait);
            if let Some(&start) = self.seen.get(&place) {
                self.close_loop(song, start)?;
                break;
            }
            let seen = Seen {
                order: self.seen.len(),
                events: self.events.len(),
                at: self.at,
            };
            self.seen.insert(place, seen);
            *left = left.checked_sub(1).ok_or(OpenError::TooLarge)?;
            if !self.run(song)? {
                break;
            }
            if self.at > MAX_STEPS {
                return Err(OpenError::TooLarge);
            }
        }
        Ok(Unfolded {
            events: self.events,
            steps: self.at,
            openings: self.openings,
        })
    }

    fn close_loop(&mut self, song: &mut Song, start: Seen) -> Result<(), OpenError> {
        if start.at == self.at {
            return Err(self.unsupported("a loop without a wait"));
        }
        if self
            .last_opening
            .is_some_and(|opened| opened >= start.order)
        {
            return Err(self.unsupported("a track opened by a loop"));
        }
        let event = Event {
            id: song.take_id(),
            at: start.at,
            kind: Kind::Loop,
        };
        self.events.insert(start.events, event);
        Ok(())
    }

    const fn unsupported(&self, what: &'static str) -> OpenError {
        OpenError::Unsupported {
            at: self.cursor,
            what,
        }
    }

    fn run(&mut self, song: &mut Song) -> Result<bool, OpenError> {
        let bytes = self.bytecode.get(self.cursor..).unwrap_or_default();
        let (instruction, len) = Instruction::read(bytes)?;
        if instruction.conditional {
            return Err(self.unsupported("a condition"));
        }
        let next = self.cursor + len;
        match instruction.command {
            Command::Note {
                key,
                velocity,
                length,
            } => self.note(song, key, velocity, length)?,
            Command::Wait(steps) => {
                let steps = self.fixed(steps)?;
                self.wait(steps);
            }
            Command::Program(value) => self.set(song, Name::Program, value)?,
            Command::OpenTrack { track, target } => self.open(track, target),
            Command::Compute { .. } => return Err(self.unsupported("a variable")),
            Command::Set { control, value } => self.control(song, control, value, next)?,
            Command::Jump(target) => {
                self.cursor = target as usize;
                return Ok(true);
            }
            Command::Call(target) => {
                if self.push(next, 0) {
                    self.cursor = target as usize;
                    return Ok(true);
                }
            }
            Command::Return => {
                if let Some(frame) = self.stack.pop() {
                    self.cursor = frame.cursor;
                    return Ok(true);
                }
            }
            Command::Repeat => {
                if let Some(cursor) = self.repeat() {
                    self.cursor = cursor;
                    return Ok(true);
                }
            }
            Command::End => return Ok(false),
        }
        self.cursor = next;
        Ok(true)
    }

    fn push(&mut self, cursor: usize, count: u8) -> bool {
        let has_room = self.stack.len() < STACK_DEPTH;
        if has_room {
            self.stack.push(Frame { cursor, count });
        }
        has_room
    }

    fn repeat(&mut self) -> Option<usize> {
        let frame = self.stack.last_mut()?;
        if frame.count == 1 {
            self.stack.pop();
            return None;
        }
        frame.count = frame.count.saturating_sub(1);
        Some(frame.cursor)
    }

    fn fixed(&self, argument: Argument) -> Result<u32, OpenError> {
        match argument {
            Argument::Value(value) => {
                u32::try_from(value).map_err(|_| self.unsupported("a negative length"))
            }
            _ => Err(self.unsupported("a length that changes")),
        }
    }

    const fn wait(&mut self, steps: u32) {
        self.at = self.at.saturating_add(steps);
    }

    fn add(&mut self, song: &mut Song, kind: Kind) {
        let id = song.take_id();
        self.events.push(Event {
            id,
            at: self.at,
            kind,
        });
    }

    fn note(
        &mut self,
        song: &mut Song,
        key: u8,
        velocity: u8,
        length: Argument,
    ) -> Result<(), OpenError> {
        let note = Note {
            key,
            velocity,
            length: self.fixed(length)?,
        };
        if velocity > LOUDEST {
            return Err(self.unsupported("a velocity above 127"));
        }
        if !note.is_valid() {
            return Err(self.unsupported("a note without an end"));
        }
        self.add(song, Kind::Note(note));
        if self.notes_wait {
            self.wait(note.length);
        }
        Ok(())
    }

    fn set(&mut self, song: &mut Song, name: Name, value: Argument) -> Result<(), OpenError> {
        let value = match value {
            Argument::Value(value) => Value::Fixed(match name {
                Name::Tie | Name::Portamento => value & 1,
                _ => value,
            }),
            Argument::Random { low, high } => Value::Drawn {
                min: low,
                max: high,
            },
            Argument::Variable(_) => return Err(self.unsupported("a variable")),
        };
        if !name.accepts(value) {
            return Err(self.unsupported("a setting out of its range"));
        }
        self.add(song, Kind::Setting { name, value });
        Ok(())
    }

    fn control(
        &mut self,
        song: &mut Song,
        control: Control,
        value: Argument,
        next: usize,
    ) -> Result<(), OpenError> {
        match (control, value) {
            (Control::NotesWait, Argument::Value(value)) => {
                self.notes_wait = value & 1 != 0;
                Ok(())
            }
            (Control::Repeat, Argument::Value(count)) => {
                let count = u8::try_from(count).map_err(|_| self.unsupported("a count"))?;
                self.push(next, count);
                Ok(())
            }
            _ => match Name::of_control(control) {
                Some(name) => self.set(song, name, value),
                None => Err(self.unsupported("a muted track or a drawn command")),
            },
        }
    }

    fn open(&mut self, track: u8, target: u32) {
        let rank = usize::from(track);
        if rank < MAX_TRACKS && rank != self.rank {
            self.last_opening = self.seen.len().checked_sub(1);
            self.openings.push(Opening {
                rank,
                cursor: target as usize,
                at: self.at + u32::from(rank < self.rank),
            });
        }
    }
}

fn check_lives(opened: &BTreeMap<usize, (Opening, Unfolded)>) -> Result<(), OpenError> {
    let mut lives: Vec<(u32, u32, usize)> = opened
        .values()
        .map(|(opening, unfolded)| {
            let repeats = unfolded.events.iter().any(|event| event.kind == Kind::Loop);
            let end = if repeats { u32::MAX } else { unfolded.steps };
            (opening.at, end, opening.cursor)
        })
        .collect();
    lives.sort_unstable();
    let mut alive_until = 0;
    for (start, end, at) in lives {
        if start > alive_until {
            let what = "a track opened as the last one ends";
            return Err(OpenError::Unsupported { at, what });
        }
        alive_until = alive_until.max(end);
    }
    Ok(())
}

pub fn open(song: &mut Song, bytecode: &[u8]) -> Result<(), OpenError> {
    let reserved = Script::reserved_tracks(bytecode);
    let mut waiting = vec![Opening {
        rank: 0,
        cursor: Script::first_instruction(reserved),
        at: 0,
    }];
    let mut left = MOST_INSTRUCTIONS;
    let mut opened = BTreeMap::new();
    while let Some(opening) = waiting.pop() {
        let Opening { rank, cursor, .. } = opening;
        if rank != 0 && reserved.unwrap_or(0) >> rank & 1 == 0 {
            continue;
        }
        if opened.contains_key(&rank) {
            return Err(OpenError::Unsupported {
                at: cursor,
                what: "a track opened twice",
            });
        }
        let mut unfolded = Reader::new(bytecode, opening).unfold(song, &mut left)?;
        waiting.append(&mut unfolded.openings);
        opened.insert(rank, (opening, unfolded));
    }
    check_lives(&opened)?;
    let opened = opened.into_iter().map(|(rank, (_, track))| (rank, track));
    let opened: Vec<(usize, Unfolded)> = opened.collect();
    let total: usize = opened.iter().map(|(_, track)| track.events.len()).sum();
    if total > MAX_EVENTS {
        return Err(OpenError::TooLarge);
    }
    let kept = opened.into_iter().filter(|(_, u)| !u.events.is_empty());
    song.tracks = kept
        .map(|(rank, unfolded)| Track {
            id: song.next_id + rank as u32,
            head: Head {
                name: format!("Track {}", rank + 1),
                muted: false,
                solo: false,
                steps: unfolded.steps,
            },
            events: unfolded.events,
        })
        .collect();
    song.next_id += MAX_TRACKS as u32;
    Ok(())
}
