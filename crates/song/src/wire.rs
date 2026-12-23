use std::sync::Arc;

use playdqmj1_audio::driver::{CHANNELS, Channel, Format, Registers};
use playdqmj1_audio::{AudioCommand, PlayerReport, PreparedSequence, REPORT_WORDS};

const TAG_PLAY_AT: u8 = 64;
const TAG_STOP_SONG: u8 = 65;
const HEAD_LEN: usize = 12;
const SERIAL_AT: usize = REPORT_WORDS;
const STARTED_AT: usize = SERIAL_AT + 1;
const ENDED_AT: usize = STARTED_AT + 2;
const VOICES_AT: usize = ENDED_AT + 2;
const VOICE_WORDS: usize = 3;
pub const STUDIO_REPORT_WORDS: usize = VOICES_AT + CHANNELS * VOICE_WORDS;
pub const SONG_PLAYER: u8 = 0;
pub const FRAMES_TO_SILENCE: u16 = 1;
const NEVER: u64 = u64::MAX;
const NO_WAVE: u32 = 0xFFFF;
const BUSY: u32 = 1;
const GENERATOR: u32 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Message {
    PlayAt {
        serial: u32,
        frame: u64,
        sequence: Arc<PreparedSequence>,
    },
    StopSong,
    Audio(AudioCommand),
}

impl Message {
    pub fn into_parts(self) -> (u8, Vec<u8>) {
        match self {
            Self::PlayAt {
                serial,
                frame,
                sequence,
            } => {
                let sequence = Arc::unwrap_or_clone(sequence).into_bytes();
                let mut payload = Vec::with_capacity(HEAD_LEN + sequence.len());
                payload.extend(serial.to_le_bytes());
                payload.extend(frame.to_le_bytes());
                payload.extend(sequence);
                (TAG_PLAY_AT, payload)
            }
            Self::StopSong => (TAG_STOP_SONG, Vec::new()),
            Self::Audio(command) => command.into_parts(),
        }
    }

    pub fn from_parts(tag: u8, mut payload: Vec<u8>) -> Option<Self> {
        match tag {
            TAG_PLAY_AT => {
                let (serial, rest) = payload.split_first_chunk()?;
                let (frame, _) = rest.split_first_chunk()?;
                let (serial, frame) = (u32::from_le_bytes(*serial), u64::from_le_bytes(*frame));
                payload.drain(..HEAD_LEN);
                let sequence = PreparedSequence::from_bytes(payload)?;
                let is_song = sequence.summary().player == SONG_PLAYER;
                is_song.then(|| Self::PlayAt {
                    serial,
                    frame,
                    sequence: Arc::new(sequence),
                })
            }
            TAG_STOP_SONG => payload.is_empty().then_some(Self::StopSong),
            _ => AudioCommand::from_parts(tag, payload).map(Self::Audio),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VoiceReport {
    pub is_busy: bool,
    pub wave: Option<u16>,
    pub is_generator: bool,
    pub duty: u8,
    pub period: u32,
    pub level: u16,
    pub starts: u32,
}

impl VoiceReport {
    pub fn of(channel: &Channel) -> Self {
        let level = u32::from(channel.volume()) << 4 >> channel.divider_shift();
        Self {
            is_busy: channel.is_busy(),
            wave: channel.wave().map(|wave| wave.index),
            is_generator: channel.format() == Format::Generator,
            duty: channel.duty(),
            period: channel.period(),
            level: level as u16,
            starts: channel.starts(),
        }
    }

    fn to_words(self) -> [u32; VOICE_WORDS] {
        let flags = (u32::from(self.is_busy) * BUSY) | (u32::from(self.is_generator) * GENERATOR);
        let wave = self.wave.map_or(NO_WAVE, u32::from);
        let period = self.period.min(0xFFFF);
        [
            flags | u32::from(self.duty) << 8 | wave << 16,
            u32::from(self.level) | period << 16,
            self.starts,
        ]
    }

    fn from_words([state, sound, starts]: [u32; VOICE_WORDS]) -> Self {
        let wave = state >> 16;
        Self {
            is_busy: state & BUSY != 0,
            is_generator: state & GENERATOR != 0,
            duty: (state >> 8) as u8 & 7,
            wave: (wave != NO_WAVE).then_some(wave as u16),
            level: sound as u16,
            period: sound >> 16,
            starts,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StudioReport {
    pub player: PlayerReport,
    pub serial: u32,
    pub started: Option<u64>,
    pub ended: Option<u64>,
    pub voices: [VoiceReport; CHANNELS],
}

pub fn voices_of(registers: &Registers) -> [VoiceReport; CHANNELS] {
    registers.channels().each_ref().map(VoiceReport::of)
}

fn frame_words(frame: Option<u64>) -> [u32; 2] {
    let frame = frame.unwrap_or(NEVER);
    [frame as u32, (frame >> 32) as u32]
}

fn words_frame(low: u32, high: u32) -> Option<u64> {
    let frame = u64::from(low) | u64::from(high) << 32;
    (frame != NEVER).then_some(frame)
}

impl StudioReport {
    pub fn to_words(&self) -> Vec<u32> {
        let mut words = self.player.to_words().to_vec();
        words.push(self.serial);
        words.extend(frame_words(self.started));
        words.extend(frame_words(self.ended));
        words.extend(self.voices.iter().flat_map(|voice| voice.to_words()));
        words
    }

    pub fn from_words(words: &[u32]) -> Option<Self> {
        let words: &[u32; STUDIO_REPORT_WORDS] = words.try_into().ok()?;
        let mut voices = [VoiceReport::default(); CHANNELS];
        let read = words[VOICES_AT..].as_chunks::<VOICE_WORDS>().0;
        for (voice, words) in voices.iter_mut().zip(read) {
            *voice = VoiceReport::from_words(*words);
        }
        Some(Self {
            player: PlayerReport::from_words(&words[..REPORT_WORDS])?,
            serial: words[SERIAL_AT],
            started: words_frame(words[STARTED_AT], words[STARTED_AT + 1]),
            ended: words_frame(words[ENDED_AT], words[ENDED_AT + 1]),
            voices,
        })
    }
}
