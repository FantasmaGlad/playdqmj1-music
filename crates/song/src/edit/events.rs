use std::collections::{BTreeSet, HashMap};

use super::{EditError, Editor};
use crate::history::Change;
use crate::setting::{Name, Value};
use crate::song::{Event, Head, Kind, MAX_STEPS, Note};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placed {
    pub at: u32,
    pub note: Note,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct NoteUpdate {
    pub id: u32,
    pub at: Option<u32>,
    pub key: Option<u8>,
    pub velocity: Option<u8>,
    pub length: Option<u32>,
}

fn check_note(placed: Placed) -> Result<(), EditError> {
    if !placed.note.is_valid() || placed.at >= MAX_STEPS {
        return Err(EditError::OutOfRange(
            "a note has a key and a velocity of 127 at most, a length and a place in the song",
        ));
    }
    Ok(())
}

impl Editor {
    fn lengthened(&self, index: usize, end: u32) -> Result<Option<Change>, EditError> {
        let track = &self.song.tracks[index];
        let steps = track.head.steps;
        if track.loop_index().is_some() {
            return Ok(None);
        }
        if end > MAX_STEPS {
            return Err(EditError::OutOfRange("a song ends at step 1048576 at most"));
        }
        let head = Head {
            steps: end,
            ..track.head.clone()
        };
        Ok((end > steps).then_some(Change::Head(index, head)))
    }

    fn check_place(&self, index: usize, at: u32) -> Result<(), EditError> {
        let track = &self.song.tracks[index];
        if track.loop_index().is_some() && at >= track.head.steps {
            return Err(EditError::OutOfRange(
                "a track that repeats plays nothing after its end",
            ));
        }
        Ok(())
    }

    pub fn add_notes(&mut self, track: u32, notes: &[Placed]) -> Result<Vec<u32>, EditError> {
        let index = self.index(track)?;
        self.has_room(notes.len())?;
        let mut end = 0;
        for &placed in notes {
            check_note(placed)?;
            self.check_place(index, placed.at)?;
            end = end.max(placed.at + placed.note.length);
        }
        let longer = self.lengthened(index, end)?;
        let ids: Vec<u32> = notes.iter().map(|_| self.song.take_id()).collect();
        let events = &self.song.tracks[index];
        let insert = ids.iter().zip(notes).map(|(&id, placed)| {
            let kind = Kind::Note(placed.note);
            let at = placed.at;
            (events.first_after(at), Event { id, at, kind })
        });
        let insert = insert.collect();
        let mut edit: Vec<Change> = longer.into_iter().collect();
        edit.extend(Self::patch(index, Vec::new(), insert));
        self.edit(edit);
        Ok(ids)
    }

    pub fn update_notes(&mut self, track: u32, updates: &[NoteUpdate]) -> Result<(), EditError> {
        let index = self.index(track)?;
        let ids: Vec<u32> = updates.iter().map(|update| update.id).collect();
        let places = self.places(index, &ids, |event| event.note().is_some())?;
        let (mut remove, mut insert, mut end) = (Vec::new(), Vec::new(), 0);
        for (update, place) in updates.iter().zip(places) {
            let events = &self.song.tracks[index];
            let event = events.events[place];
            let Some(note) = event.note() else {
                return Err(EditError::UnknownEvent(update.id));
            };
            let note = Note {
                key: update.key.unwrap_or(note.key),
                velocity: update.velocity.unwrap_or(note.velocity),
                length: update.length.unwrap_or(note.length),
            };
            let at = update.at.unwrap_or(event.at);
            check_note(Placed { at, note })?;
            let kind = Kind::Note(note);
            if at == event.at && kind == event.kind {
                continue;
            }
            end = end.max(at + note.length);
            remove.push(place);
            let id = event.id;
            if at == event.at {
                insert.push((place, Event { id, at, kind }));
            } else {
                self.check_place(index, at)?;
                insert.push((events.first_after(at), Event { id, at, kind }));
            }
        }
        let mut edit: Vec<Change> = self.lengthened(index, end)?.into_iter().collect();
        edit.extend(Self::patch(index, remove, insert));
        self.edit(edit);
        Ok(())
    }

    fn places(
        &self,
        index: usize,
        ids: &[u32],
        is_its: impl Fn(&Event) -> bool,
    ) -> Result<Vec<usize>, EditError> {
        let events = &self.song.tracks[index].events;
        let known: HashMap<u32, usize> = events
            .iter()
            .enumerate()
            .filter(|(_, event)| is_its(event))
            .map(|(place, event)| (event.id, place))
            .collect();
        let mut seen = BTreeSet::new();
        ids.iter()
            .map(|&id| {
                let place = known.get(&id).filter(|_| seen.insert(id));
                place.copied().ok_or(EditError::UnknownEvent(id))
            })
            .collect()
    }

    pub fn remove_events(
        &mut self,
        track: u32,
        ids: &[u32],
        is_its: impl Fn(&Event) -> bool,
    ) -> Result<(), EditError> {
        let index = self.index(track)?;
        let places = self.places(index, ids, is_its)?;
        let edit = Self::patch(index, places, Vec::new());
        self.edit(edit.into_iter().collect());
        Ok(())
    }

    pub fn set(&mut self, track: u32, at: u32, name: Name, value: Value) -> Result<u32, EditError> {
        let index = self.index(track)?;
        if !name.accepts(value) {
            return Err(EditError::OutOfRange(
                "a value is out of the range of its setting",
            ));
        }
        if at >= MAX_STEPS {
            return Err(EditError::OutOfRange("a song ends at step 1048576 at most"));
        }
        let kind = Kind::Setting { name, value };
        let events = &self.song.tracks[index];
        let (first, last) = (events.first_at(at), events.first_after(at));
        let instant = events.events[first..last].iter();
        let same = |event: &Event| matches!(event.setting(), Some((known, _)) if known == name);
        if let Some(place) = instant.clone().rposition(same).map(|place| first + place) {
            let event = events.events[place];
            if event.kind != kind {
                let patch = Self::patch(index, vec![place], vec![(place, Event { kind, ..event })]);
                self.edit(patch.into_iter().collect());
            }
            return Ok(event.id);
        }
        self.has_room(1)?;
        self.check_place(index, at)?;
        let mut instant = instant;
        let place = instant
            .position(|event| event.note().is_some())
            .map_or(last, |place| first + place);
        let longer = self.lengthened(index, at)?;
        let id = self.song.take_id();
        let mut edit: Vec<Change> = longer.into_iter().collect();
        edit.extend(Self::patch(
            index,
            Vec::new(),
            vec![(place, Event { id, at, kind })],
        ));
        self.edit(edit);
        Ok(id)
    }
}
