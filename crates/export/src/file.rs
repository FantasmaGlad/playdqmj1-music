use playdqmj1_audio::AudioQuality;
use playdqmj1_song::live::{VoiceNames, prepare};
use playdqmj1_song::{Instruments, Song};

use crate::encoder::{Encoded, Encoder, Part, SoundFormat};
use crate::error::ExportError;
use crate::estimate::Estimate;
use crate::length::Length;
use crate::mp3::Block;
use crate::name::track_name;
use crate::renderer::{Channels, Renderer};
use crate::zip::Zip;

pub const LARGEST_FILE: u64 = u32::MAX as u64;
const BLOCK: usize = 4_096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    Append(Vec<u8>),
    Rewrite { at: u64, bytes: Vec<u8> },
}

#[derive(Debug, Clone, PartialEq)]
pub struct SoundOptions {
    pub format: SoundFormat,
    pub sample_rate: u32,
    pub channels: Channels,
    pub quality: AudioQuality,
    pub loops: u32,
    pub fade_seconds: f64,
    pub per_track: bool,
    pub artist: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Stem {
    track: u32,
    title: String,
    file: String,
}

fn stems_of(song: &Song, extension: &str) -> Vec<Stem> {
    let heard = (1..).zip(&song.tracks).filter(|(_, t)| song.is_heard(t));
    let stems = heard.map(|(number, track)| Stem {
        track: track.id,
        title: track.head.name.clone(),
        file: format!("{}.{extension}", track_name(number, &track.head.name)),
    });
    stems.collect()
}

#[derive(Debug)]
struct Plan {
    length: Length,
    stems: Vec<Stem>,
    estimate: Estimate,
}

impl Plan {
    fn new(song: &Song, options: &SoundOptions, extension: &str) -> Result<Self, ExportError> {
        let rate = options.sample_rate;
        let length = Length::of(song, options.loops, options.fade_seconds, rate)?;
        let channels = options.channels.count();
        let (mut bytes, mut most) = options.format.lens(rate, channels, length.frames);
        let mut stems = Vec::new();
        if options.per_track {
            stems = stems_of(song, extension);
            if stems.is_empty() {
                return Err(ExportError::Silent);
            }
            let zipped = |len| Zip::len_of(stems.iter().map(|stem| stem.file.as_str()), len);
            (bytes, most) = (zipped(bytes), zipped(most));
        }
        if most > LARGEST_FILE {
            return Err(ExportError::TooLarge(most));
        }
        let estimate = Estimate {
            seconds: length.frames as f64 / f64::from(rate),
            bytes,
            exact: length.silent_after.is_none(),
            approximate: bytes != most,
            losses: Vec::new(),
            truncated: false,
        };
        Ok(Self {
            length,
            stems,
            estimate,
        })
    }
}

pub fn estimate(
    song: &Song,
    options: &SoundOptions,
    extension: &str,
) -> Result<Estimate, ExportError> {
    Plan::new(song, options, extension).map(|plan| plan.estimate)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Measure,
    Open,
    Sound,
    Answer { is_first: bool, is_last: bool },
    Close,
    Directory,
    Done,
}

#[derive(Debug)]
struct Whole {
    file: Option<Vec<u8>>,
    bytes: u64,
}

#[derive(Debug)]
enum Work {
    Sound(Box<SoundExport>),
    Whole(Whole),
}

#[derive(Debug)]
pub struct FileExport(Work);

impl FileExport {
    pub fn new(
        song: &Song,
        instruments: &Instruments,
        options: &SoundOptions,
        extension: &str,
    ) -> Result<Self, ExportError> {
        let sound = SoundExport::new(song, instruments, options, extension)?;
        Ok(Self(Work::Sound(Box::new(sound))))
    }

    pub const fn whole(file: Vec<u8>) -> Self {
        Self(Work::Whole(Whole {
            file: Some(file),
            bytes: 0,
        }))
    }

    pub fn is_done(&self) -> bool {
        match &self.0 {
            Work::Sound(sound) => sound.stage == Stage::Done,
            Work::Whole(whole) => whole.file.is_none(),
        }
    }

    pub fn bytes(&self) -> u64 {
        match &self.0 {
            Work::Sound(sound) => sound.bytes,
            Work::Whole(whole) => whole.bytes,
        }
    }

    pub fn progress(&self) -> f64 {
        match &self.0 {
            Work::Sound(sound) => sound.progress(),
            Work::Whole(whole) => f64::from(u8::from(whole.file.is_none())),
        }
    }

    pub fn step(&mut self) -> Result<Option<Piece>, ExportError> {
        match &mut self.0 {
            Work::Sound(sound) => sound.step(),
            Work::Whole(whole) => {
                let file = whole.file.take();
                whole.bytes += file.as_ref().map_or(0, Vec::len) as u64;
                Ok(file.map(Piece::Append))
            }
        }
    }

    pub fn take_block(&mut self) -> Option<Block> {
        match &mut self.0 {
            Work::Sound(sound) => sound.asked.take(),
            Work::Whole(_) => None,
        }
    }

    pub fn receive(&mut self, part: Part) -> Option<Piece> {
        match &mut self.0 {
            Work::Sound(sound) => sound.receive(part),
            Work::Whole(_) => None,
        }
    }
}

#[derive(Debug)]
struct SoundExport {
    song: Song,
    instruments: Instruments,
    options: SoundOptions,
    length: Length,
    stems: Vec<Stem>,
    zip: Zip,
    renderer: Renderer,
    encoder: Encoder,
    head: Vec<u8>,
    asked: Option<Block>,
    stage: Stage,
    part: usize,
    turns: usize,
    bytes: u64,
    block: Vec<f32>,
}

fn renderer(
    song: &Song,
    instruments: &Instruments,
    options: &SoundOptions,
    length: Length,
) -> Result<Renderer, ExportError> {
    let sequence = prepare(song, 0, instruments, &mut VoiceNames::default())?;
    let sequence = sequence.ok_or(ExportError::Unplayable)?;
    let SoundOptions {
        sample_rate,
        quality,
        channels,
        ..
    } = *options;
    Renderer::new(sequence, sample_rate, quality, channels, length)
}

fn alone(song: &Song, track: u32) -> Song {
    let mut song = song.clone();
    for each in &mut song.tracks {
        each.head.solo = each.id == track;
    }
    song
}

impl SoundExport {
    fn new(
        song: &Song,
        instruments: &Instruments,
        options: &SoundOptions,
        extension: &str,
    ) -> Result<Self, ExportError> {
        let Plan { length, stems, .. } = Plan::new(song, options, extension)?;
        let is_measured = !stems.is_empty() && length.silent_after.is_some();
        let first = stems.first().filter(|_| !is_measured);
        let renderer = match first {
            Some(stem) => renderer(&alone(song, stem.track), instruments, options, length)?,
            None => renderer(song, instruments, options, length)?,
        };
        let title = first.map_or(&song.title, |stem| &stem.title);
        let (encoder, head) = Encoder::new(options, title, length.frames)?;
        Ok(Self {
            song: song.clone(),
            instruments: instruments.clone(),
            options: options.clone(),
            length,
            stems,
            zip: Zip::default(),
            renderer,
            encoder,
            head,
            asked: None,
            stage: if is_measured {
                Stage::Measure
            } else {
                Stage::Open
            },
            part: 0,
            turns: 0,
            bytes: 0,
            block: vec![0.0; BLOCK * options.channels.count()],
        })
    }

    fn progress(&self) -> f64 {
        let measured = self.turns - self.part + usize::from(self.stage == Stage::Measure);
        let turns = self.stems.len().max(1) + measured;
        let current = match self.stage {
            Stage::Measure | Stage::Sound | Stage::Answer { .. } => self.renderer.progress(),
            Stage::Close => 1.0,
            Stage::Open | Stage::Directory | Stage::Done => 0.0,
        };
        (self.turns as f64 + current) / turns as f64
    }

    fn step(&mut self) -> Result<Option<Piece>, ExportError> {
        let piece = match self.stage {
            Stage::Measure => {
                self.renderer.fill(&mut self.block);
                if self.renderer.is_over() {
                    self.length = self.length.exactly(self.renderer.frames());
                    self.turns += 1;
                    self.start_stem()?;
                }
                None
            }
            Stage::Open => {
                self.stage = Stage::Sound;
                Some(self.open())
            }
            Stage::Sound => self.sound()?,
            Stage::Close => {
                self.part += 1;
                self.turns += 1;
                self.close()?
            }
            Stage::Directory => {
                self.stage = Stage::Done;
                Some(Piece::Append(self.zip.directory(self.bytes)))
            }
            Stage::Answer { .. } | Stage::Done => None,
        };
        Ok(self.counted(piece))
    }

    fn counted(&mut self, piece: Option<Piece>) -> Option<Piece> {
        if let Some(Piece::Append(bytes)) = &piece {
            self.bytes += bytes.len() as u64;
        }
        piece
    }

    fn open(&mut self) -> Piece {
        let stem = self.stems.get(self.part);
        let mut bytes = stem.map_or_default(|stem| self.zip.open(&stem.file, self.bytes));
        bytes.extend(&self.head);
        Piece::Append(bytes)
    }

    fn sound(&mut self) -> Result<Option<Piece>, ExportError> {
        let frames = self.renderer.fill(&mut self.block);
        let samples = &self.block[..frames * self.options.channels.count()];
        let end = self.renderer.is_over().then(|| self.renderer.frames());
        match self.encoder.encode(samples, end)? {
            Encoded::Part(part) => {
                self.zip.add(&part.sound);
                if end.is_some() {
                    self.head = part.head;
                    self.stage = Stage::Close;
                }
                Ok(Some(Piece::Append(part.sound)))
            }
            Encoded::Asked(block) => {
                self.stage = Stage::Answer {
                    is_first: block.is_first,
                    is_last: block.is_last,
                };
                self.asked = Some(block);
                Ok(None)
            }
        }
    }

    fn receive(&mut self, part: Part) -> Option<Piece> {
        let Stage::Answer { is_first, is_last } = self.stage else {
            return None;
        };
        let Part { head, sound } = part;
        self.zip.add(&sound);
        self.stage = if is_last { Stage::Close } else { Stage::Sound };
        let opening = if is_first { &head[..] } else { &[] };
        let piece = Piece::Append([opening, &sound].concat());
        if is_last {
            self.head.extend(head);
        }
        self.counted(Some(piece))
    }

    fn close(&mut self) -> Result<Option<Piece>, ExportError> {
        let head = std::mem::take(&mut self.head);
        if !self.stems.is_empty() {
            self.start_stem()?;
            return Ok(self.zip.close(&head));
        }
        self.stage = Stage::Done;
        Ok(Some(Piece::Rewrite { at: 0, bytes: head }))
    }

    fn start_stem(&mut self) -> Result<(), ExportError> {
        let Some(stem) = self.stems.get(self.part) else {
            self.stage = Stage::Directory;
            return Ok(());
        };
        let song = alone(&self.song, stem.track);
        self.renderer = renderer(&song, &self.instruments, &self.options, self.length)?;
        (self.encoder, self.head) = Encoder::new(&self.options, &stem.title, self.length.frames)?;
        self.stage = Stage::Open;
        Ok(())
    }
}
