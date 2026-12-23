use std::collections::BTreeMap;
use std::fmt;

use playdqmj1_core::formats::FormatError;
use playdqmj1_core::formats::audio::sseq::{Argument, Command, Control, Instruction, Script};

use crate::chase::{Chase, placed, player_settings};
use crate::repeat::Place;
use crate::resume::{Launch, Sounding, resumed};
use crate::setting::{Command as SettingCommand, Name, Value};
use crate::song::{Event, Kind, MAX_TRACKS, Note, Song, Track};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CompileError {
    Format(FormatError),
    TooManyTracks,
}

impl fmt::Display for CompileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Format(err) => write!(f, "{err}"),
            Self::TooManyTracks => write!(f, "a song has at most {MAX_TRACKS} tracks"),
        }
    }
}

impl std::error::Error for CompileError {}

impl From<FormatError> for CompileError {
    fn from(err: FormatError) -> Self {
        Self::Format(err)
    }
}

pub trait Programs {
    fn program(&mut self, track: &Track, program: u16) -> u16;

    fn of_note(&mut self, _track: &Track, _note: &Event) -> Option<u16> {
        None
    }

    fn keeps(&self, _name: Name, _value: Value) -> bool {
        true
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct OwnPrograms;

impl Programs for OwnPrograms {
    fn program(&mut self, _: &Track, program: u16) -> u16 {
        program
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Label {
    Track(usize),
    Event(usize, usize),
}

const fn note_of(note: Note) -> Command {
    Command::Note {
        key: note.key,
        velocity: note.velocity,
        length: Argument::Value(note.length.cast_signed()),
    }
}

struct Writer<'a, P> {
    out: Vec<u8>,
    known: BTreeMap<Label, u32>,
    found: BTreeMap<Label, u32>,
    programs: &'a mut P,
    resumed: &'a [(u32, Sounding)],
}

impl<P: Programs> Writer<'_, P> {
    fn put(&mut self, command: Command) -> Result<(), CompileError> {
        Ok(Instruction::from(command).write(&mut self.out)?)
    }

    fn mark(&mut self, label: Label) {
        let at = u32::try_from(self.out.len()).unwrap_or(u32::MAX);
        self.found.insert(label, at);
    }

    fn target(&self, label: Label) -> u32 {
        self.known.get(&label).copied().unwrap_or(0)
    }

    fn wait(&mut self, steps: u32) -> Result<(), CompileError> {
        if steps == 0 {
            return Ok(());
        }
        self.put(Command::Wait(Argument::Value(steps.cast_signed())))
    }

    fn set(&mut self, track: &Track, name: Name, value: Value) -> Result<(), CompileError> {
        if !self.programs.keeps(name, value) {
            return Ok(());
        }
        let argument = match value {
            Value::Fixed(value) => Argument::Value(value),
            Value::Drawn { min, max } => Argument::Random {
                low: min,
                high: max,
            },
        };
        let command = match (name.traits().command, argument) {
            (SettingCommand::Program, Argument::Value(program)) => {
                let program = self.programs.program(track, program as u16);
                Command::Program(Argument::Value(program.into()))
            }
            (SettingCommand::Program, value) => Command::Program(value),
            (SettingCommand::Control(control), value) => Command::Set { control, value },
        };
        self.put(command)
    }

    fn head(&mut self, song: &Song, track: &Track) -> Result<(), CompileError> {
        let set = |control, value| Command::Set {
            control,
            value: Argument::Value(value),
        };
        if !song.is_heard(track) {
            self.put(set(Control::Mute, 1))?;
        }
        if track.notes().next().is_some() {
            self.put(set(Control::NotesWait, 0))?;
        }
        let program = self.programs.program(track, 0);
        if program != 0 {
            self.put(Command::Program(Argument::Value(program.into())))?;
        }
        Ok(())
    }

    fn body(&mut self, rank: usize, track: &Track) -> Result<(), CompileError> {
        let mut now = 0;
        for (index, event) in track.events.iter().enumerate() {
            self.wait(event.at - now)?;
            now = event.at;
            self.mark(Label::Event(rank, index));
            self.event(track, event)?;
        }
        let end = track.events.len();
        self.wait(track.head.steps - now)?;
        self.mark(Label::Event(rank, end));
        self.put(match track.loop_index() {
            Some(index) => Command::Jump(self.target(Label::Event(rank, index))),
            None => Command::End,
        })
    }

    fn event(&mut self, track: &Track, event: &Event) -> Result<(), CompileError> {
        match event.kind {
            Kind::Note(note) => {
                if let Some(program) = self.programs.of_note(track, event) {
                    self.put(Command::Program(Argument::Value(program.into())))?;
                }
                self.put(note_of(note))
            }
            Kind::Setting { name, value } => self.set(track, name, value),
            Kind::Loop => Ok(()),
        }
    }

    fn entry(&mut self, rank: usize, track: &Track, place: Place) -> Result<(), CompileError> {
        let next = track.first_at(place.at);
        let at = track
            .events
            .get(next)
            .map_or(track.head.steps, |event| event.at);
        self.wait(at - place.at)?;
        self.put(Command::Jump(self.target(Label::Event(rank, next))))
    }

    fn change(&mut self, track: &Track, from: Launch, to: Launch) -> Result<(), CompileError> {
        for (before, (name, value)) in from.settings().zip(to.settings()) {
            if before != (name, value) {
                self.set(track, name, value)?;
            }
        }
        Ok(())
    }

    fn resume(&mut self, track: &Track) -> Result<bool, CompileError> {
        let resumed = self.resumed.iter();
        let mut its = resumed.filter(|(id, _)| *id == track.id).peekable();
        let Some((_, first)) = its.peek() else {
            return Ok(false);
        };
        if first.is_tied {
            self.set(track, Name::Tie, Value::Fixed(1))?;
        }
        let mut now = Launch::default();
        for (_, sounding) in its {
            self.change(track, now, sounding.launch)?;
            now = sounding.launch;
            self.put(note_of(sounding.note))?;
        }
        let after = now.with(Name::Transpose, 0).with(Name::Sweep, 0);
        self.change(track, now, after)?;
        Ok(true)
    }

    fn middle(&mut self, song: &Song, step: u64) -> Result<(), CompileError> {
        for (rank, (track, place)) in placed(song, step).enumerate() {
            if place.is_none() && rank != 0 {
                continue;
            }
            self.mark(Label::Track(rank));
            self.head(song, track)?;
            if rank == 0 {
                for (name, value) in player_settings(song, step) {
                    self.set(track, name, value)?;
                }
            }
            let Some(place) = place else {
                self.put(Command::End)?;
                continue;
            };
            let is_resumed = self.resume(track)?;
            for (name, value) in Chase::of(track, Some(place)).of_the_track() {
                if name != Name::Tie || !is_resumed {
                    self.set(track, name, value)?;
                }
            }
            self.entry(rank, track, place)?;
        }
        for (rank, track) in song.tracks.iter().enumerate() {
            self.body(rank, track)?;
        }
        Ok(())
    }

    fn opening(&mut self, opened: &[usize]) -> Result<(), CompileError> {
        for &rank in opened.iter().filter(|&&rank| rank != 0) {
            self.put(Command::OpenTrack {
                track: rank as u8,
                target: self.target(Label::Track(rank)),
            })?;
        }
        Ok(())
    }

    fn song(&mut self, song: &Song, step: u64) -> Result<(), CompileError> {
        if song.tracks.is_empty() {
            return self.put(Command::End);
        }
        let opened: Vec<usize> = placed(song, step)
            .enumerate()
            .filter(|(rank, (_, place))| *rank == 0 || place.is_some())
            .map(|(rank, _)| rank)
            .collect();
        if opened.len() > 1 {
            let mask = opened.iter().fold(0, |mask, rank| mask | 1 << rank);
            self.out.extend(Script::reservation(mask));
            self.opening(&opened)?;
        }
        if step != 0 {
            return self.middle(song, step);
        }
        for (rank, track) in song.tracks.iter().enumerate() {
            self.mark(Label::Track(rank));
            self.head(song, track)?;
            self.body(rank, track)?;
        }
        Ok(())
    }
}

pub fn compile(
    song: &Song,
    step: u64,
    programs: &mut impl Programs,
) -> Result<Vec<u8>, CompileError> {
    if song.tracks.len() > MAX_TRACKS {
        return Err(CompileError::TooManyTracks);
    }
    let resumed = if step == 0 {
        Vec::new()
    } else {
        resumed(song, step)
    };
    let mut known = BTreeMap::new();
    let mut out = Vec::new();
    for _ in 0..2 {
        let mut writer = Writer {
            out: Vec::new(),
            known,
            found: BTreeMap::new(),
            programs: &mut *programs,
            resumed: &resumed,
        };
        writer.song(song, step)?;
        (known, out) = (writer.found, writer.out);
    }
    Ok(out)
}
