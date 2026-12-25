use std::sync::Arc;

use playdqmj1_audio::{AudioCommand, AudioQuality, MasterVolume, PreparedSequence};
use playdqmj1_song::live::{FIRST_PREVIEW_PLAYER, PREVIEWS};
use playdqmj1_song::song::Course;
use playdqmj1_song::wire::{FRAMES_TO_SILENCE, Message, StudioReport};
use playdqmj1_song::{FrameClock, Pace, Song};

const SWAPS_PER_SECOND: u32 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Stopped,
    Playing,
    Paused,
}

impl State {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Stopped => "stopped",
            Self::Playing => "playing",
            Self::Paused => "paused",
        }
    }
}

#[derive(Debug, Clone)]
struct Run {
    serial: u32,
    from: u64,
    pace: Pace,
    course: Course,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Held {
    pub track: u32,
    pub key: u8,
    pub sounds: bool,
    order: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Start {
    pub step: u64,
    frame: u64,
}

impl Start {
    pub const fn now(step: u64) -> Self {
        Self { step, frame: 0 }
    }

    pub const fn is_now(self) -> bool {
        self.frame == 0
    }
}

#[derive(Debug)]
pub struct Transport {
    pub state: State,
    pub volume: MasterVolume,
    pub quality: AudioQuality,
    pub held: [Option<Held>; PREVIEWS as usize],
    waits_at: u64,
    course: Course,
    serial: u32,
    run: Option<Run>,
    before: Option<Run>,
    report: Option<StudioReport>,
    is_stale: bool,
    previewed: u32,
}

fn placed(step: u64, before: Course, now: Course) -> u64 {
    if before == now {
        return step;
    }
    before.fold(step).into()
}

impl Transport {
    pub fn new() -> Self {
        Self {
            state: State::Stopped,
            volume: MasterVolume::default(),
            quality: AudioQuality::default(),
            held: [None; PREVIEWS as usize],
            waits_at: 0,
            course: Course::Ends(0),
            serial: 0,
            run: None,
            before: None,
            report: None,
            is_stale: false,
            previewed: 0,
        }
    }

    pub const fn report(&self) -> Option<&StudioReport> {
        self.report.as_ref()
    }

    fn is_heard(&self) -> bool {
        let run = self.run.as_ref().map(|run| run.serial);
        let report = self.report.as_ref();
        report.is_some_and(|r| Some(r.serial) == run && r.started.is_some())
    }

    pub fn step(&mut self) -> u64 {
        if self.state != State::Playing {
            return self.waits_at;
        }
        self.played().unwrap_or(self.waits_at)
    }

    fn played(&mut self) -> Option<u64> {
        let report = self.report?;
        let runs = [&mut self.run, &mut self.before];
        let mut runs = runs.into_iter().flatten();
        let run = runs.find(|run| run.serial == report.serial)?;
        let metrics = report.player.metrics?;
        let frames = report.ended.unwrap_or(metrics.frames_rendered);
        let clock = FrameClock::new(metrics.sample_rate);
        let ticks = clock.ticks(report.started?, frames);
        let next = run.pace.steps_after(ticks).max(run.from + 1);
        run.pace.forget_before(ticks);
        Some(placed(next - 1, run.course, self.course))
    }

    pub fn swap(&mut self) -> Option<Start> {
        if !self.is_stale || self.state != State::Playing || !self.is_heard() {
            return None;
        }
        let report = self.report?;
        let metrics = report.player.metrics?;
        if report.ended.is_some() {
            return None;
        }
        let clock = FrameClock::new(metrics.sample_rate);
        let margin = u64::from(metrics.sample_rate / SWAPS_PER_SECOND);
        let frame = clock.starting_frame(metrics.frames_rendered + margin);
        let ticks = clock.ticks(report.started?, frame);
        let run = self.run.as_mut()?;
        let step = placed(run.pace.steps_after(ticks), run.course, self.course);
        Some(Start { step, frame })
    }

    pub fn play(&mut self, song: &Song, start: Start, sequence: PreparedSequence) -> Message {
        self.serial = self.serial.wrapping_add(1);
        let run = Run {
            serial: self.serial,
            from: start.step,
            pace: Pace::new(song, start.step),
            course: self.course,
        };
        let before = self.run.replace(run);
        self.before = before.filter(|_| !start.is_now());
        self.state = State::Playing;
        self.waits_at = start.step;
        self.is_stale = false;
        Message::PlayAt {
            serial: self.serial,
            frame: start.frame,
            sequence: Arc::new(sequence),
        }
    }

    pub fn edited(&mut self, song: &Song) {
        let before = std::mem::replace(&mut self.course, song.course());
        self.waits_at = placed(self.waits_at, before, self.course);
        self.is_stale |= self.state == State::Playing;
    }

    pub fn pause(&mut self) -> bool {
        if self.state != State::Playing {
            return false;
        }
        self.waits_at = self.step();
        self.state = State::Paused;
        true
    }

    pub const fn wait_at(&mut self, step: u64) {
        self.waits_at = step;
    }

    pub fn stop(&mut self) -> bool {
        let was_playing = self.state == State::Playing;
        self.state = State::Stopped;
        self.waits_at = 0;
        self.is_stale = false;
        was_playing
    }

    pub fn hear(&mut self, report: &StudioReport) -> bool {
        self.report = Some(*report);
        let is_over = self.state == State::Playing && self.is_heard() && report.ended.is_some();
        if is_over {
            self.stop();
        }
        is_over
    }

    pub fn hold(&mut self, track: u32, key: u8) -> u8 {
        self.previewed = self.previewed.wrapping_add(1);
        let order = self.previewed;
        let same = |held: &Option<Held>| held.is_some_and(|h| h.track == track && h.key == key);
        let slot = self.held.iter().position(same);
        let slot = slot.or_else(|| self.held.iter().position(Option::is_none));
        let oldest = || {
            let held = self.held.iter().enumerate();
            let oldest = held.min_by_key(|(_, held)| held.map(|held| (held.sounds, held.order)));
            oldest.map_or(0, |(slot, _)| slot)
        };
        let slot = slot.unwrap_or_else(oldest);
        self.held[slot] = Some(Held {
            track,
            key,
            sounds: true,
            order,
        });
        slot as u8
    }

    pub fn release(&mut self, track: u32, key: u8) -> Option<u8> {
        let mut held = self.held.iter_mut().enumerate();
        let is_it = |held: &Option<Held>| held.is_some_and(|h| h.track == track && h.key == key);
        let (slot, held) = held.find(|(_, held)| is_it(held))?;
        *held = None;
        Some(slot as u8)
    }

    pub fn silence(&mut self, goes: impl Fn(&Held) -> bool) -> Vec<Message> {
        let players = (FIRST_PREVIEW_PLAYER..).zip(&mut self.held);
        let stops = players.filter_map(|(player, held)| {
            let held = held.as_mut().filter(|held| held.sounds && goes(held))?;
            held.sounds = false;
            Some(Message::Audio(AudioCommand::Stop {
                player,
                frames: FRAMES_TO_SILENCE,
            }))
        });
        stops.collect()
    }

    pub fn settings(&self) -> [Message; 2] {
        [
            Message::Audio(AudioCommand::SetQuality(self.quality)),
            Message::Audio(AudioCommand::SetMasterVolume(self.volume)),
        ]
    }
}
