use crate::song::{Event, Track};

pub const MOST_PLAYED: usize = 1 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place {
    pub at: u32,
    pub has_looped: bool,
}

pub fn place_of(track: &Track, step: u64) -> Option<Place> {
    let steps = u64::from(track.head.steps);
    match track.loop_start() {
        Some(start) if step >= steps => {
            let len = (steps - u64::from(start)).max(1);
            Some(Place {
                at: start + ((step - steps) % len) as u32,
                has_looped: true,
            })
        }
        None if step > steps => None,
        _ => Some(Place {
            at: step as u32,
            has_looped: false,
        }),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Played<'a> {
    pub at: u64,
    pub turn: u32,
    pub order: usize,
    pub event: &'a Event,
}

pub fn played(track: &Track, steps: u32) -> impl Iterator<Item = Played<'_>> {
    let start = track.loop_start().unwrap_or(0);
    let len = (track.head.steps - start).max(1);
    let again = track.loop_index().map(|index| index + 1);
    let turns = again.map_or(0, |_| steps.saturating_sub(start) / len);
    (0..=turns).flat_map(move |turn| {
        let events = track.events.iter().enumerate();
        let first = if turn == 0 { 0 } else { again.unwrap_or(0) };
        events.skip(first).map(move |(order, event)| Played {
            at: u64::from(event.at) + u64::from(turn) * u64::from(len),
            turn,
            order,
            event,
        })
    })
}
