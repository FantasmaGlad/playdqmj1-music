mod events;
mod tracks;

pub use events::{NoteUpdate, Placed};
pub use tracks::{LoopStart, TrackUpdate};

use std::fmt;

use crate::history::{Change, History};
use crate::song::{Event, MAX_EVENTS, MAX_NAME, Song};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditError {
    UnknownTrack(u32),
    UnknownEvent(u32),
    OutOfRange(&'static str),
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownTrack(id) => write!(f, "the song has no track {id}"),
            Self::UnknownEvent(id) => write!(f, "the track has no such event {id}"),
            Self::OutOfRange(what) => f.write_str(what),
        }
    }
}

impl std::error::Error for EditError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Editor {
    pub song: Song,
    history: History,
    revision: u32,
}

fn check_name(name: &str) -> Result<(), EditError> {
    if name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err(EditError::OutOfRange(
            "a name has at most 64 characters, and no control character",
        ));
    }
    Ok(())
}

fn merged(mut kept: Vec<(usize, usize, Event)>) -> Vec<(usize, Event)> {
    kept.sort_by_key(|(before, known, event)| (*before, event.at, *known));
    let placed = kept.into_iter().enumerate();
    placed
        .map(|(added, (before, _, event))| (before + added, event))
        .collect()
}

impl Editor {
    pub fn new(song: Song) -> Self {
        Self::at(song, 1)
    }

    pub fn at(song: Song, revision: u32) -> Self {
        Self {
            song,
            history: History::default(),
            revision,
        }
    }

    pub const fn revision(&self) -> u32 {
        self.revision
    }

    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }

    pub fn undo(&mut self) -> bool {
        let changed = self.history.undo(&mut self.song);
        self.revision += u32::from(changed);
        changed
    }

    pub fn redo(&mut self) -> bool {
        let changed = self.history.redo(&mut self.song);
        self.revision += u32::from(changed);
        changed
    }

    fn edit(&mut self, edit: Vec<Change>) {
        if !edit.is_empty() {
            self.history.edit(&mut self.song, edit);
            self.revision += 1;
        }
    }

    fn index(&self, track: u32) -> Result<usize, EditError> {
        let index = self.song.track_index(track);
        index.ok_or(EditError::UnknownTrack(track))
    }

    fn has_room(&self, added: usize) -> Result<(), EditError> {
        if self.song.events() + added > MAX_EVENTS {
            return Err(EditError::OutOfRange("a song has at most 65536 events"));
        }
        Ok(())
    }

    pub fn rename(&mut self, title: String) -> Result<(), EditError> {
        check_name(&title)?;
        self.edit(vec![Change::Title(title)]);
        Ok(())
    }

    fn patch(track: usize, mut remove: Vec<usize>, insert: Vec<(usize, Event)>) -> Option<Change> {
        if remove.is_empty() && insert.is_empty() {
            return None;
        }
        remove.sort_unstable();
        let insert = insert.into_iter().map(|(before, event)| {
            let gone = remove.partition_point(|&index| index < before);
            (before - gone, before, event)
        });
        Some(Change::Events {
            track,
            insert: merged(insert.collect()),
            remove,
        })
    }
}
