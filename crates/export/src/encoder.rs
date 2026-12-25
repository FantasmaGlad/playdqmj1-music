use crate::container::Container;
use crate::error::ExportError;
use crate::file::SoundOptions;
use crate::flac::{self, Flac};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoundFormat {
    Pcm(Container),
    Flac,
}

impl SoundFormat {
    pub fn lens(self, channels: usize, frames: usize) -> (u64, u64) {
        match self {
            Self::Pcm(container) => {
                let len = container.len(channels, frames);
                (len, len)
            }
            Self::Flac => flac::lens(channels, frames),
        }
    }
}

#[derive(Debug)]
pub struct End {
    pub sound: Vec<u8>,
    pub head: Vec<u8>,
}

#[derive(Debug)]
pub enum Encoder {
    Pcm {
        container: Container,
        sample_rate: u32,
        channels: usize,
    },
    Flac(Flac),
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
        }
    }

    pub fn encode(&mut self, samples: &[f32]) -> Result<Vec<u8>, ExportError> {
        match self {
            Self::Pcm { container, .. } => Ok(container.encode(samples)),
            Self::Flac(flac) => flac.encode(samples),
        }
    }

    pub fn finish(&mut self, frames: usize) -> Result<End, ExportError> {
        match self {
            Self::Pcm {
                container,
                sample_rate,
                channels,
            } => Ok(End {
                sound: Vec::new(),
                head: container.header(*sample_rate, *channels, frames),
            }),
            Self::Flac(flac) => flac.finish(),
        }
    }
}
