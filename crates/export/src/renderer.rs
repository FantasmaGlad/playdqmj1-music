use std::sync::Arc;

use playdqmj1_audio::{AudioCommand, AudioPlayer, AudioQuality, PreparedSequence};

use crate::error::ExportError;
use crate::length::Length;

const RUN: usize = 1_024;
const SIDES: usize = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channels {
    Mono,
    Stereo,
}

impl Channels {
    pub const fn count(self) -> usize {
        match self {
            Self::Mono => 1,
            Self::Stereo => SIDES,
        }
    }

    pub const fn from_count(count: u8) -> Option<Self> {
        match count {
            1 => Some(Self::Mono),
            2 => Some(Self::Stereo),
            _ => None,
        }
    }
}

#[derive(Debug)]
pub struct Renderer {
    player: AudioPlayer,
    channels: Channels,
    length: Length,
    frames: usize,
    is_over: bool,
}

impl Renderer {
    pub fn new(
        sequence: PreparedSequence,
        sample_rate: u32,
        quality: AudioQuality,
        channels: Channels,
        length: Length,
    ) -> Result<Self, ExportError> {
        let mut player = AudioPlayer::new(sample_rate);
        player.apply(AudioCommand::SetQuality(quality));
        let refused = player.apply(AudioCommand::Play(Arc::new(sequence)));
        if refused.is_some() {
            return Err(ExportError::Unplayable);
        }
        Ok(Self {
            player,
            channels,
            length,
            frames: 0,
            is_over: false,
        })
    }

    pub const fn frames(&self) -> usize {
        self.frames
    }

    pub const fn is_over(&self) -> bool {
        self.is_over
    }

    pub fn progress(&self) -> f64 {
        self.frames as f64 / self.length.frames.max(1) as f64
    }

    pub fn fill(&mut self, block: &mut [f32]) -> usize {
        let channels = self.channels.count();
        let room = block.len() / channels;
        let mut filled = 0;
        while filled < room && !self.is_over {
            let until_check = RUN - self.frames % RUN;
            let left = self.length.frames - self.frames;
            let run = until_check.min(left).min(room - filled);
            self.render(&mut block[filled * channels..][..run * channels]);
            filled += run;
            self.is_over = self.frames == self.length.frames || self.is_silent();
        }
        filled
    }

    fn is_silent(&self) -> bool {
        let metrics = self.player.report().metrics;
        self.frames.is_multiple_of(RUN)
            && self
                .length
                .silent_after
                .is_some_and(|end| self.frames > end)
            && metrics.is_some_and(|m| m.sequence_players == 0 && m.active_channels == 0)
    }

    fn render(&mut self, out: &mut [f32]) {
        let mut sound = [0.0f32; RUN * SIDES];
        let channels = self.channels.count();
        let sound = &mut sound[..out.len() / channels * SIDES];
        self.player.render(sound);
        let sides = sound.as_chunks::<SIDES>().0;
        for (frame, &[left, right]) in out.chunks_exact_mut(channels).zip(sides) {
            let gain = self.length.gain(self.frames);
            match frame {
                [both] => *both = f32::midpoint(left, right) * gain,
                _ => frame.copy_from_slice(&[left * gain, right * gain]),
            }
            self.frames += 1;
        }
    }
}
