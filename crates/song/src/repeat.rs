use crate::song::{Event, Track};

pub const MOST_PLAYED: u64 = 1 << 20;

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
            let (turns, passed) = ((step - steps) / len, (step - steps) % len);
            let is_at_the_end = passed == 0;
            Some(Place {
                at: if is_at_the_end {
                    track.head.steps
                } else {
                    start + passed as u32
                },
                has_looped: turns > 0 || !is_at_the_end,
            })
        }
        None if step > steps => None,
        _ => Some(Place {
            at: step as u32,
            has_looped: false,
        }),
    }
}

fn turns(track: &Track, steps: u32) -> u32 {
    let start = track.loop_start().unwrap_or(steps);
    steps.saturating_sub(start) / track.head.steps.saturating_sub(start).max(1)
}

pub fn count_played(track: &Track, steps: u32) -> u64 {
    let again = track
        .loop_index()
        .map_or(0, |index| track.events.len() - index - 1);
    track.events.len() as u64 + u64::from(turns(track, steps)) * again as u64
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
    let turns = turns(track, steps);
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
