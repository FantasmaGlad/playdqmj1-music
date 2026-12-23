use crate::song::Track;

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
