use std::sync::Arc;

use playdqmj1_audio::{AudioCommand, AudioMetrics, AudioPlayer, PreparedSequence};
use playdqmj1_song::wire::{FRAMES_TO_SILENCE, Message, SONG_PLAYER, StudioReport, voices_of};

#[derive(Debug)]
struct Pending {
    serial: u32,
    frame: u64,
    sequence: Arc<PreparedSequence>,
}

#[derive(Debug)]
pub struct SongPlayer {
    player: AudioPlayer,
    pending: Option<Pending>,
    frames: u64,
    serial: u32,
    started: Option<u64>,
    ended: Option<u64>,
    refused: u32,
}

impl SongPlayer {
    pub fn new(sample_rate: u32) -> Result<Self, String> {
        let player = AudioPlayer::new(sample_rate);
        if player.sample_rate() != sample_rate {
            return Err(format!("no sound at {sample_rate} Hz"));
        }
        Ok(Self {
            player,
            pending: None,
            frames: 0,
            serial: 0,
            started: None,
            ended: None,
            refused: 0,
        })
    }

    pub const fn refuse(&mut self) {
        self.refused = self.refused.saturating_add(1);
    }

    pub fn apply(&mut self, message: Message) {
        match message {
            Message::PlayAt {
                serial,
                frame,
                sequence,
            } => {
                self.pending = Some(Pending {
                    serial,
                    frame,
                    sequence,
                });
                self.start_pending();
            }
            Message::StopSong => {
                self.pending = None;
                self.end();
                self.command(AudioCommand::Stop {
                    player: SONG_PLAYER,
                    frames: FRAMES_TO_SILENCE,
                });
            }
            Message::Audio(AudioCommand::StopAll) => self.silence(),
            Message::Audio(command) => self.command(command),
        }
    }

    fn command(&mut self, command: AudioCommand) {
        drop(self.player.apply(command));
    }

    fn silence(&mut self) {
        self.pending = None;
        self.end();
        let report = self.player.report();
        let is_heard = |metrics: &AudioMetrics| {
            metrics.active_channels > 0 || metrics.sequence_players | metrics.stream_players != 0
        };
        let Some(metrics) = report.metrics.filter(is_heard) else {
            return self.command(AudioCommand::StopAll);
        };
        self.refused = self.refused.saturating_add(report.rejected_commands);
        self.player = AudioPlayer::new(metrics.sample_rate);
        (self.frames, self.started, self.ended) = (0, None, None);
        self.command(AudioCommand::SetQuality(metrics.quality));
        if let Some(volume) = report.master_volume {
            self.command(AudioCommand::SetMasterVolume(volume));
        }
    }

    fn end(&mut self) {
        if self.started.is_some() && self.ended.is_none() {
            self.ended = Some(self.frames);
        }
    }

    fn start_pending(&mut self) {
        let is_due = |pending: &mut Pending| pending.frame <= self.frames;
        if let Some(pending) = self.pending.take_if(is_due) {
            self.serial = pending.serial;
            self.started = Some(self.frames);
            self.ended = None;
            self.command(AudioCommand::Play(pending.sequence));
        }
    }

    fn until_pending(&self) -> usize {
        let pending = self.pending.as_ref();
        pending.map_or(usize::MAX, |pending| {
            usize::try_from(pending.frame.saturating_sub(self.frames)).unwrap_or(usize::MAX)
        })
    }

    pub fn render(&mut self, out: &mut [f32]) {
        let mut out = out;
        while !out.is_empty() {
            self.start_pending();
            let frames = self.until_pending().min(out.len() / 2);
            let (now, later) = out.split_at_mut(frames * 2);
            self.player.render(now);
            self.frames += frames as u64;
            out = later;
        }
    }

    pub fn report(&mut self) -> StudioReport {
        let mut player = self.player.report();
        player.rejected_commands = player.rejected_commands.saturating_add(self.refused);
        let players = player.metrics.map_or(0, |metrics| metrics.sequence_players);
        if players >> SONG_PLAYER & 1 == 0 {
            self.end();
        }
        StudioReport {
            player,
            serial: self.serial,
            started: self.started,
            ended: self.ended,
            voices: voices_of(self.player.registers()),
        }
    }
}
