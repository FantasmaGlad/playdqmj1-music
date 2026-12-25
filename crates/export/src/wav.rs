use std::fmt;
use std::sync::Arc;

use playdqmj1_audio::{AudioCommand, AudioPlayer, AudioQuality, PreparedSequence};
use playdqmj1_song::pace::{seconds_of, ticks_within};
use playdqmj1_song::{Pace, Song};

pub const MAX_SECONDS: u32 = 1_800;
const LONGEST_TAIL_SECONDS: f64 = 10.0;
const LAST_FADE_SECONDS: f64 = 1.0;
const HEADER_LEN: usize = 44;
const CHANNELS: u16 = 2;
const SAMPLE_BYTES: u16 = 2;
const FRAME_BYTES: usize = (CHANNELS * SAMPLE_BYTES) as usize;
const PCM: u16 = 1;
const FULL_SCALE: f32 = 32_768.0;
const RUN: usize = 1_024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SampleRate {
    Console,
    Studio,
}

impl SampleRate {
    pub const fn hertz(self) -> u32 {
        match self {
            Self::Console => 32_768,
            Self::Studio => 48_000,
        }
    }

    pub const fn from_hertz(hertz: u32) -> Option<Self> {
        match hertz {
            32_768 => Some(Self::Console),
            48_000 => Some(Self::Studio),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WavOptions {
    pub sample_rate: SampleRate,
    pub quality: AudioQuality,
    pub loops: u32,
    pub fade_seconds: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WavError {
    Empty,
    TooLong,
    NoRoom,
    Refused,
}

impl fmt::Display for WavError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => f.write_str("the song has no step to play"),
            Self::TooLong => write!(f, "a sound file lasts at most {MAX_SECONDS} seconds"),
            Self::NoRoom => f.write_str("there is no memory for a file of this length"),
            Self::Refused => f.write_str("the synthesizer refuses the song"),
        }
    }
}

impl std::error::Error for WavError {}

#[derive(Debug)]
pub struct WavExport {
    player: AudioPlayer,
    sample_rate: SampleRate,
    ends_alone: bool,
    ends_at: usize,
    fade_from: usize,
    frames: usize,
    longest: usize,
    bytes: Vec<u8>,
    is_done: bool,
}

fn frames_of(seconds: f64, rate: SampleRate) -> usize {
    (seconds * f64::from(rate.hertz())).ceil() as usize
}

fn seconds_before_the_end(song: &Song, loops: u32) -> Result<f64, WavError> {
    let repeated = song.repeated().map_or(0, |(start, end)| {
        u64::from(start) + u64::from(end - start) * u64::from(loops.max(1))
    });
    let once = song.tracks.iter().filter(|its| its.loop_index().is_none());
    let once = once.map(|track| u64::from(track.head.steps)).max();
    let end = repeated.max(once.unwrap_or(0));
    if end == 0 {
        return Err(WavError::Empty);
    }
    let ticks = Pace::new(song, 0).tick_within(end, ticks_within(MAX_SECONDS));
    ticks.map(seconds_of).ok_or(WavError::TooLong)
}

impl WavExport {
    pub fn new(
        song: &Song,
        sequence: PreparedSequence,
        options: &WavOptions,
    ) -> Result<Self, WavError> {
        let WavOptions {
            sample_rate,
            quality,
            loops,
            fade_seconds,
        } = *options;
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
            return Err(WavError::TooLong);
        }
        let mut player = AudioPlayer::new(sample_rate.hertz());
        player.apply(AudioCommand::SetQuality(quality));
        if player
            .apply(AudioCommand::Play(Arc::new(sequence)))
            .is_some()
        {
            return Err(WavError::Refused);
        }
        let longest = frames_of(before_fade + after, sample_rate);
        let mut bytes = Vec::new();
        let room = bytes.try_reserve_exact(HEADER_LEN + longest * FRAME_BYTES);
        room.map_err(|_| WavError::NoRoom)?;
        bytes.resize(HEADER_LEN, 0);
        Ok(Self {
            player,
            sample_rate,
            ends_alone,
            ends_at: frames_of(before_fade, sample_rate),
            fade_from: longest - frames_of(fade, sample_rate).min(longest),
            frames: 0,
            longest,
            bytes,
            is_done: false,
        })
    }

    pub const fn is_done(&self) -> bool {
        self.is_done
    }

    pub fn progress(&self) -> f64 {
        if self.is_done {
            return 1.0;
        }
        self.frames as f64 / self.longest.max(1) as f64
    }

    pub fn advance(&mut self, frames: usize) {
        let mut left = frames;
        while left > 0 && !self.is_done {
            let until_check = RUN - self.frames % RUN;
            let run = left.min(until_check).min(self.longest - self.frames);
            self.render(run);
            left -= run;
            if self.frames == self.longest || self.is_over() {
                self.finish();
            }
        }
    }

    fn is_over(&self) -> bool {
        let metrics = self.player.report().metrics;
        self.ends_alone
            && self.frames.is_multiple_of(RUN)
            && self.frames > self.ends_at
            && metrics.is_some_and(|m| m.sequence_players == 0 && m.active_channels == 0)
    }

    fn render(&mut self, frames: usize) {
        let mut pcm = [0.0f32; RUN * CHANNELS as usize];
        let pcm = &mut pcm[..frames * usize::from(CHANNELS)];
        self.player.render(pcm);
        for pair in pcm.as_chunks::<{ CHANNELS as usize }>().0 {
            let gain = self.gain();
            for sample in pair {
                let level = (sample * gain * FULL_SCALE).round() as i16;
                self.bytes.extend(level.to_le_bytes());
            }
            self.frames += 1;
        }
    }

    fn gain(&self) -> f32 {
        if self.frames < self.fade_from {
            return 1.0;
        }
        let fade = (self.longest - self.fade_from).max(1) as f32;
        (self.longest - self.frames) as f32 / fade
    }

    fn finish(&mut self) {
        self.is_done = true;
        let rate = self.sample_rate.hertz();
        let data = (self.frames * FRAME_BYTES) as u32;
        let frame = CHANNELS * SAMPLE_BYTES;
        let header: [&[u8]; 13] = [
            b"RIFF",
            &(data + HEADER_LEN as u32 - 8).to_le_bytes(),
            b"WAVE",
            b"fmt ",
            &16u32.to_le_bytes(),
            &PCM.to_le_bytes(),
            &CHANNELS.to_le_bytes(),
            &rate.to_le_bytes(),
            &(rate * u32::from(frame)).to_le_bytes(),
            &frame.to_le_bytes(),
            &(SAMPLE_BYTES * 8).to_le_bytes(),
            b"data",
            &data.to_le_bytes(),
        ];
        self.bytes[..HEADER_LEN].copy_from_slice(&header.concat());
    }

    pub const fn byte_len(&self) -> usize {
        self.bytes.len()
    }

    pub fn into_bytes(self) -> Option<Vec<u8>> {
        self.is_done.then_some(self.bytes)
    }
}
