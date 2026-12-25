use playdqmj1_song::pace::{seconds_of, ticks_within};
use playdqmj1_song::{Pace, Song};

use crate::error::ExportError;

pub const MAX_SECONDS: u32 = 1_800;
const LONGEST_TAIL_SECONDS: f64 = 10.0;
const LAST_FADE_SECONDS: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Length {
    pub frames: usize,
    pub silent_after: Option<usize>,
    longest: usize,
    fade_from: usize,
}

fn seconds_before_the_end(song: &Song, loops: u32) -> Result<f64, ExportError> {
    let repeated = song.repeated().map_or(0, |(start, end)| {
        u64::from(start) + u64::from(end - start) * u64::from(loops.max(1))
    });
    let end = repeated.max(song.steps().into());
    if end == 0 {
        return Err(ExportError::Empty);
    }
    let ticks = Pace::new(song, 0).tick_within(end, ticks_within(MAX_SECONDS));
    ticks.map(seconds_of).ok_or(ExportError::TooLong)
}

impl Length {
    pub fn of(song: &Song, loops: u32, fade_seconds: f64, rate: u32) -> Result<Self, ExportError> {
        let ends_alone = song.repeated().is_none();
        let before_fade = seconds_before_the_end(song, loops)?;
        let (after, fade) = if ends_alone {
            let left = f64::from(MAX_SECONDS) - before_fade;
            let after = left.min(LONGEST_TAIL_SECONDS);
            (after, after.min(LAST_FADE_SECONDS))
        } else {
            (fade_seconds.max(0.0), fade_seconds.max(0.0))
        };
        if before_fade + after > f64::from(MAX_SECONDS) {
            return Err(ExportError::TooLong);
        }
        let frames_of = |seconds: f64| (seconds * f64::from(rate)).ceil() as usize;
        let longest = frames_of(before_fade + after);
        Ok(Self {
            frames: longest,
            silent_after: ends_alone.then(|| frames_of(before_fade)),
            longest,
            fade_from: longest - frames_of(fade).min(longest),
        })
    }

    pub const fn exactly(self, frames: usize) -> Self {
        Self {
            frames,
            silent_after: None,
            ..self
        }
    }

    pub fn gain(&self, frame: usize) -> f32 {
        if frame < self.fade_from {
            return 1.0;
        }
        let fade = (self.longest - self.fade_from).max(1) as f32;
        (self.longest - frame) as f32 / fade
    }
}
