use super::{EditError, Editor, check_name};
use crate::history::Change;
use crate::setting::{Name, Value};
use crate::song::{Event, Head, Kind, MAX_STEPS, MAX_TRACKS, STEPS_PER_QUARTER, Track};

const FIRST_STEPS: u32 = 16 * STEPS_PER_QUARTER;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoopStart {
    At(u32),
    Never,
}

impl LoopStart {
    const fn step(self) -> Option<u32> {
        match self {
            Self::At(step) => Some(step),
            Self::Never => None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrackUpdate {
    pub name: Option<String>,
    pub program: Option<u16>,
    pub muted: Option<bool>,
    pub solo: Option<bool>,
    pub loop_start: Option<LoopStart>,
    pub steps: Option<u32>,
}

fn growth(edit: &[Change]) -> usize {
    let growths = edit.iter().map(|change| match change {
        Change::Events { remove, insert, .. } => (insert.len(), remove.len()),
        _ => (0, 0),
    });
    let (added, removed) = growths.fold((0, 0), |(a, r), (add, gone)| (a + add, r + gone));
    added.saturating_sub(removed)
}

impl Editor {
    pub fn add_track(&mut self, name: String, program: u16) -> Result<u32, EditError> {
        check_name(&name)?;
        if self.song.tracks.len() >= MAX_TRACKS {
            return Err(EditError::OutOfRange("a song has at most 16 tracks"));
        }
        let repeated = self.song.repeated();
        self.has_room(1 + usize::from(repeated.is_some()))?;
        let id = self.song.take_id();
        let program = Kind::Setting {
            name: Name::Program,
            value: Value::Fixed(program.into()),
        };
        let repeated = repeated.map(|(start, _)| (start, Kind::Loop));
        let events = [repeated, Some((0, program))].into_iter().flatten();
        let events = events.map(|(at, kind)| Event {
            id: self.song.take_id(),
            at,
            kind,
        });
        let mut events: Vec<Event> = events.collect();
        events.sort_by_key(|event| event.at);
        let track = Track {
            id,
            head: Head {
                name,
                muted: false,
                solo: false,
                steps: match self.song.steps() {
                    0 => FIRST_STEPS,
                    steps => steps,
                },
            },
            events,
        };
        let index = self.song.tracks.len();
        self.edit(vec![Change::Insert(index, Box::new(track))]);
        Ok(id)
    }

    pub fn remove_track(&mut self, track: u32) -> Result<(), EditError> {
        let index = self.index(track)?;
        self.edit(vec![Change::Remove(index)]);
        Ok(())
    }

    pub fn update_track(&mut self, track: u32, update: TrackUpdate) -> Result<(), EditError> {
        let index = self.index(track)?;
        let edit = self.track_edit(index, update)?;
        self.has_room(growth(&edit))?;
        self.edit(edit);
        Ok(())
    }

    pub fn repeat(&mut self, start: LoopStart, steps: Option<u32>) -> Result<(), EditError> {
        let steps = match start {
            LoopStart::At(_) => Some(steps.unwrap_or_else(|| self.song.steps())),
            LoopStart::Never => steps,
        };
        let mut edit = Vec::new();
        for index in 0..self.song.tracks.len() {
            let update = TrackUpdate {
                loop_start: Some(start),
                steps,
                ..TrackUpdate::default()
            };
            edit.extend(self.track_edit(index, update)?);
        }
        self.has_room(growth(&edit))?;
        self.edit(edit);
        Ok(())
    }

    fn track_edit(&mut self, index: usize, update: TrackUpdate) -> Result<Vec<Change>, EditError> {
        let mut edit = Vec::new();
        let mut head = self.song.tracks[index].head.clone();
        if let Some(name) = update.name {
            check_name(&name)?;
            head.name = name;
        }
        head.muted = update.muted.unwrap_or(head.muted);
        head.solo = update.solo.unwrap_or(head.solo);
        head.steps = update.steps.unwrap_or(head.steps);
        self.check_length(index, head.steps, update.loop_start)?;
        let (mut remove, mut insert) = (Vec::new(), Vec::new());
        if let Some(start) = update.loop_start {
            self.place_loop(index, start.step(), &mut remove, &mut insert);
        }
        if let Some(program) = update.program {
            self.place_program(index, program, &mut remove, &mut insert)?;
        }
        if head != self.song.tracks[index].head {
            edit.push(Change::Head(index, head));
        }
        edit.extend(Self::patch(index, remove, insert));
        Ok(edit)
    }

    fn check_length(
        &self,
        index: usize,
        steps: u32,
        loop_start: Option<LoopStart>,
    ) -> Result<(), EditError> {
        let track = &self.song.tracks[index];
        let start = loop_start.map_or_else(|| track.loop_start(), LoopStart::step);
        let last = track.events.iter().rev().find(|e| e.kind != Kind::Loop);
        if steps > MAX_STEPS || last.is_some_and(|event| event.at > steps) {
            return Err(EditError::OutOfRange(
                "a track ends after its last event, at step 1048576 at most",
            ));
        }
        if start.is_some_and(|start| start >= steps) {
            return Err(EditError::OutOfRange("a loop starts before the track ends"));
        }
        Ok(())
    }

    fn place_program(
        &mut self,
        index: usize,
        program: u16,
        remove: &mut Vec<usize>,
        insert: &mut Vec<(usize, Event)>,
    ) -> Result<(), EditError> {
        let kind = Kind::Setting {
            name: Name::Program,
            value: Value::Fixed(program.into()),
        };
        let track = &self.song.tracks[index];
        let known = track.program_event().copied();
        if let Some(event) = known {
            if event.kind != kind {
                let place = track.events.iter().position(|e| e.id == event.id);
                let place = place.ok_or(EditError::UnknownEvent(event.id))?;
                remove.push(place);
                insert.push((place, Event { kind, ..event }));
            }
            return Ok(());
        }
        let repeats_from_start = track.loop_index().filter(|_| track.loop_start() == Some(0));
        let place = repeats_from_start.map_or(0, |index| index + 1);
        let id = self.song.take_id();
        insert.push((place, Event { id, at: 0, kind }));
        Ok(())
    }

    fn place_loop(
        &mut self,
        index: usize,
        start: Option<u32>,
        remove: &mut Vec<usize>,
        insert: &mut Vec<(usize, Event)>,
    ) {
        let track = &self.song.tracks[index];
        if track.loop_start() == start {
            return;
        }
        remove.extend(track.loop_index());
        if let Some(at) = start {
            let place = track.first_at(at);
            let id = self.song.take_id();
            let kind = Kind::Loop;
            insert.push((place, Event { id, at, kind }));
        }
    }
}
