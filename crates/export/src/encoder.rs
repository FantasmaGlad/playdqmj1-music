use crate::container::Container;
use crate::error::ExportError;
use crate::file::SoundOptions;
use crate::flac::{self, Flac};
use crate::mp3::{self, Bitrate, Block, Mp3Settings};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoundFormat {
    Pcm(Container),
    Flac,
    Mp3(Bitrate),
}

impl SoundFormat {
    pub fn lens(self, sample_rate: u32, channels: usize, frames: usize) -> (u64, u64) {
        match self {
            Self::Pcm(container) => {
                let len = container.len(channels, frames);
                (len, len)
            }
            Self::Flac => flac::lens(channels, frames),
            Self::Mp3(bitrate) => bitrate.lens(sample_rate, channels, frames),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Part {
    pub head: Vec<u8>,
    pub sound: Vec<u8>,
}

#[derive(Debug)]
pub struct Outside {
    settings: Mp3Settings,
    is_opened: bool,
}

impl Outside {
    fn block(&mut self, samples: &[f32], is_last: bool) -> Block {
        Block {
            settings: self.settings,
            samples: samples.to_vec(),
            is_first: !std::mem::replace(&mut self.is_opened, true),
            is_last,
        }
    }
}

#[derive(Debug)]
pub enum Encoded {
    Part(Part),
    Asked(Block),
}

#[derive(Debug)]
pub enum Encoder {
    Pcm {
        container: Container,
        sample_rate: u32,
        channels: usize,
    },
    Flac(Flac),
    Outside(Outside),
}

impl Encoder {
    pub fn new(
        options: &SoundOptions,
        title: &str,
        frames: usize,
    ) -> Result<(Self, Vec<u8>), ExportError> {
        let (sample_rate, channels) = (options.sample_rate, options.channels.count());
        match options.format {
            SoundFormat::Pcm(container) => {
                let encoder = Self::Pcm {
                    container,
                    sample_rate,
                    channels,
                };
                Ok((encoder, container.header(sample_rate, channels, frames)))
            }
            SoundFormat::Flac => {
                let tags = [("TITLE", title), ("ARTIST", &options.artist)];
                let (flac, head) = Flac::new(sample_rate, channels, &tags)?;
                Ok((Self::Flac(flac), head))
            }
            SoundFormat::Mp3(bitrate) => {
                let settings = Mp3Settings {
                    sample_rate,
                    channels: channels as u8,
                    bitrate,
                };
                let outside = Outside {
                    settings,
                    is_opened: false,
                };
                let head = mp3::tag(title, &options.artist)?;
                Ok((Self::Outside(outside), head))
            }
        }
    }

    pub fn encode(&mut self, samples: &[f32], end: Option<usize>) -> Result<Encoded, ExportError> {
        let part = match self {
            Self::Pcm {
                container,
                sample_rate,
                channels,
            } => Part {
                head: end.map_or_default(|end| container.header(*sample_rate, *channels, end)),
                sound: container.encode(samples),
            },
            Self::Flac(flac) => flac.encode(samples, end.is_some())?,
            Self::Outside(outside) => {
                return Ok(Encoded::Asked(outside.block(samples, end.is_some())));
            }
        };
        Ok(Encoded::Part(part))
    }
}
