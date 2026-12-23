use std::collections::VecDeque;

use crate::song::{Event, Head, Song, Track};

pub const MAX_UNDO: usize = 1_000;
const MAX_HELD_EVENTS: usize = 1 << 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    Title(String),
    Insert(usize, Box<Track>),
    Remove(usize),
    Head(usize, Head),
    Events {
        track: usize,
        remove: Vec<usize>,
        insert: Vec<(usize, Event)>,
    },
}

impl Change {
    fn weight(&self) -> usize {
        match self {
            Self::Title(_) | Self::Remove(_) | Self::Head(..) => 1,
            Self::Insert(_, track) => 1 + track.events.len(),
            Self::Events { remove, insert, .. } => 1 + remove.len() + insert.len(),
        }
    }

    fn apply(self, song: &mut Song) -> Self {
        match self {
            Self::Title(title) => Self::Title(core::mem::replace(&mut song.title, title)),
            Self::Insert(index, track) => {
                song.tracks.insert(index, *track);
                Self::Remove(index)
            }
            Self::Remove(index) => Self::Insert(index, Box::new(song.tracks.remove(index))),
            Self::Head(index, head) => Self::Head(
                index,
                core::mem::replace(&mut song.tracks[index].head, head),
            ),
            Self::Events {
                track,
                remove,
                insert,
            } => {
                let events = &mut song.tracks[track].events;
                let removed = take(events, &remove);
                let placed = insert.iter().map(|(index, _)| *index).collect();
                put(events, insert);
                Self::Events {
                    track,
                    remove: placed,
                    insert: removed,
                }
            }
        }
    }
}

fn take(events: &mut Vec<Event>, indices: &[usize]) -> Vec<(usize, Event)> {
    let removed = indices
        .iter()
        .map(|&index| (index, events[index]))
        .collect();
    let mut wanted = indices.iter().copied().peekable();
    let mut index = 0;
    events.retain(|_| {
        let goes = wanted.next_if_eq(&index).is_some();
        index += 1;
        !goes
    });
    removed
}

fn put(events: &mut Vec<Event>, insert: Vec<(usize, Event)>) {
    if insert.is_empty() {
        return;
    }
    let mut kept = core::mem::take(events).into_iter();
    for (index, event) in insert {
        events.extend(kept.by_ref().take(index - events.len()));
        events.push(event);
    }
    events.extend(kept);
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Pile {
    edits: VecDeque<Vec<Change>>,
    weight: usize,
}

impl Pile {
    fn push(&mut self, edit: Vec<Change>) {
        self.weight += edit.iter().map(Change::weight).sum::<usize>();
        self.edits.push_back(edit);
        while self.edits.len() > MAX_UNDO || self.weight > MAX_HELD_EVENTS {
            let Some(oldest) = self.edits.pop_front() else {
                break;
            };
            self.weight -= oldest.iter().map(Change::weight).sum::<usize>();
        }
    }

    fn pop(&mut self) -> Option<Vec<Change>> {
        let edit = self.edits.pop_back()?;
        self.weight -= edit.iter().map(Change::weight).sum::<usize>();
        Some(edit)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct History {
    past: Pile,
    future: Pile,
}

fn run(song: &mut Song, edit: Vec<Change>) -> Vec<Change> {
    let changes = edit.into_iter().map(|change| change.apply(song));
    let mut inverse: Vec<Change> = changes.collect();
    inverse.reverse();
    inverse
}

impl History {
    pub fn edit(&mut self, song: &mut Song, edit: Vec<Change>) {
        self.past.push(run(song, edit));
        self.future = Pile::default();
    }

    pub fn undo(&mut self, song: &mut Song) -> bool {
        let edit = self.past.pop();
        let found = edit.is_some();
        if let Some(edit) = edit {
            self.future.push(run(song, edit));
        }
        found
    }

    pub fn redo(&mut self, song: &mut Song) -> bool {
        let edit = self.future.pop();
        let found = edit.is_some();
        if let Some(edit) = edit {
            self.past.push(run(song, edit));
        }
        found
    }

    pub fn can_undo(&self) -> bool {
        !self.past.edits.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.future.edits.is_empty()
    }
}
