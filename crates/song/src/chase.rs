use std::collections::BTreeMap;

use crate::repeat::{Place, place_of};
use crate::setting::{Name, Value};
use crate::song::{Event, HIGHEST_KEY, Kind, Song, Track};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Chase {
    settings: BTreeMap<Name, Value>,
}

impl Chase {
    pub fn of(track: &Track, place: Option<Place>) -> Self {
        let mut chase = Self::default();
        let start = track.loop_index().map_or(0, |index| index + 1);
        let end = |at| track.first_at(at);
        match place {
            None => chase.follow(&track.events),
            Some(Place { at, loops: 0 }) => chase.follow(&track.events[..end(at)]),
            Some(Place { at, loops }) => {
                chase.follow(&track.events);
                if loops > 1 {
                    chase.follow(&track.events[start..]);
                }
                chase.follow(&track.events[start..end(at)]);
            }
        }
        chase
    }

    fn follow(&mut self, events: &[Event]) {
        for event in events {
            self.apply(event);
        }
    }

    fn fixed(&self, name: Name) -> i32 {
        match self.settings.get(&name) {
            Some(Value::Fixed(value)) => *value,
            _ => 0,
        }
    }

    pub fn sounding_key(&self, key: u8) -> u8 {
        let transposed = i32::from(key) + self.fixed(Name::Transpose);
        transposed.clamp(0, i32::from(HIGHEST_KEY)) as u8
    }

    pub fn apply(&mut self, event: &Event) {
        match event.kind {
            Kind::Note(note) => {
                let key = i32::from(self.sounding_key(note.key));
                self.settings.insert(Name::PortamentoKey, Value::Fixed(key));
                self.settings
                    .entry(Name::Portamento)
                    .or_insert(Value::Fixed(0));
            }
            Kind::Setting { name, value } => {
                self.settings.insert(name, value);
                if let (Name::PortamentoKey, Value::Fixed(key)) = (name, value) {
                    let key = (key + self.fixed(Name::Transpose)) as u8;
                    self.settings.insert(name, Value::Fixed(key.into()));
                    self.settings.insert(Name::Portamento, Value::Fixed(1));
                }
            }
            Kind::Loop => {}
        }
    }

    pub fn get(&self, name: Name) -> Option<Value> {
        self.settings.get(&name).copied()
    }

    pub fn of_the_track(&self) -> impl Iterator<Item = (Name, Value)> {
        let settings = self.settings.iter().map(|(name, value)| (*name, *value));
        settings.filter(|(name, _)| !name.belongs_to_the_player())
    }
}

fn last_of(track: &Track, name: Name, step: u64) -> Option<(u64, Value)> {
    let is_its = |event: &&Event| matches!(event.setting(), Some((found, _)) if found == name);
    let value = |event: &Event| Some(event.setting()?.1);
    let steps = u64::from(track.head.steps);
    let looped = track.loop_index().filter(|_| step >= steps);
    if let Some(index) = looped {
        let body = &track.events[index + 1..];
        let start = u64::from(track.events[index].at);
        let len = (steps - start).max(1);
        let passed = (step - steps) / len;
        let place = start + (step - steps) % len;
        let now = body
            .iter()
            .rev()
            .find(|event| u64::from(event.at) < place && is_its(event));
        if let Some(event) = now {
            return Some((
                steps + passed * len + u64::from(event.at) - start,
                value(event)?,
            ));
        }
        if let Some(event) = body.iter().rev().find(is_its) {
            let begun = steps + passed * len - len;
            return Some((begun + u64::from(event.at) - start, value(event)?));
        }
    }
    let past = |event: &&Event| looped.is_some() || u64::from(event.at) < step;
    let event = track.events.iter().rev().filter(past).find(is_its)?;
    Some((u64::from(event.at), value(event)?))
}

pub fn player_settings(song: &Song, step: u64) -> impl Iterator<Item = (Name, Value)> {
    let names = [Name::Tempo, Name::PlayerVolume];
    names.into_iter().filter_map(move |name| {
        let mut found: Option<(u64, Value)> = None;
        for track in &song.tracks {
            if let Some((at, value)) = last_of(track, name, step)
                && found.is_none_or(|(known, _)| at >= known)
            {
                found = Some((at, value));
            }
        }
        Some((name, found?.1))
    })
}

pub fn placed(song: &Song, step: u64) -> impl Iterator<Item = (&Track, Option<Place>)> {
    song.tracks
        .iter()
        .map(move |track| (track, place_of(track, step)))
}
