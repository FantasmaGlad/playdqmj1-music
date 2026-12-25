#[cfg(target_arch = "wasm32")]
mod page;

use std::fmt;

use mp3lame_encoder::{
    Bitrate, Builder, Encoder, FlushGap, InterleavedPcm, MonoPcm, Quality, VbrMode,
    max_required_buffer_size,
};

const FRAME_BITS_PER_KILOBIT: u32 = 1_152 * 1_000 / 8;
const FIRST_FRAME_WHEN_VARIABLE: u16 = 128;

const RATES: [(u16, Bitrate, Quality); 6] = [
    (128, Bitrate::Kbps128, Quality::Good),
    (160, Bitrate::Kbps160, Quality::Nice),
    (192, Bitrate::Kbps192, Quality::NearBest),
    (224, Bitrate::Kbps224, Quality::SecondBest),
    (256, Bitrate::Kbps256, Quality::Best),
    (320, Bitrate::Kbps320, Quality::Best),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Settings {
    pub sample_rate: u32,
    pub channels: u8,
    pub bitrate: u16,
    pub is_variable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Refused;

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the MP3 encoder refuses the sound")
    }
}

impl std::error::Error for Refused {}

fn refused<E>(_: E) -> Refused {
    Refused
}

#[derive(Debug, PartialEq, Eq)]
pub struct Part {
    pub head: Vec<u8>,
    pub sound: Vec<u8>,
}

pub struct Mp3 {
    encoder: Encoder,
    head: usize,
    left_of_head: usize,
}

impl fmt::Debug for Mp3 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Mp3").finish_non_exhaustive()
    }
}

fn encoder(settings: Settings, bitrate: Bitrate, quality: Quality) -> Result<Encoder, Refused> {
    let Settings {
        sample_rate,
        channels,
        is_variable,
        ..
    } = settings;
    let mut builder = Builder::new().ok_or(Refused)?;
    builder.set_sample_rate(sample_rate).map_err(refused)?;
    let same = sample_rate.try_into().map_err(refused)?;
    builder
        .set_output_sample_rate(Some(same))
        .map_err(refused)?;
    builder.set_num_channels(channels).map_err(refused)?;
    builder.set_quality(Quality::VeryNice).map_err(refused)?;
    if is_variable {
        builder.set_vbr_mode(VbrMode::Mtrh).map_err(refused)?;
        builder.set_vbr_quality(quality).map_err(refused)?;
    } else {
        builder.set_vbr_mode(VbrMode::Off).map_err(refused)?;
        builder.set_brate(bitrate).map_err(refused)?;
    }
    builder.set_to_write_vbr_tag(true).map_err(refused)?;
    builder.build().map_err(refused)
}

impl Mp3 {
    pub fn new(settings: Settings) -> Result<Self, Refused> {
        let mut rates = RATES.into_iter();
        let known = rates.find(|(bitrate, ..)| *bitrate == settings.bitrate);
        let (_, bitrate, quality) = known.ok_or(Refused)?;
        let encoder = encoder(settings, bitrate, quality)?;
        let of_the_head = if settings.is_variable {
            FIRST_FRAME_WHEN_VARIABLE
        } else {
            settings.bitrate
        };
        let head = FRAME_BITS_PER_KILOBIT * u32::from(of_the_head) / settings.sample_rate;
        Ok(Self {
            encoder,
            head: head as usize,
            left_of_head: head as usize,
        })
    }

    pub fn encode(&mut self, samples: &[f32], is_last: bool) -> Result<Part, Refused> {
        let is_first = self.left_of_head == self.head;
        let mut sound = Vec::with_capacity(max_required_buffer_size(samples.len()));
        let encoded = if self.encoder.num_channels() == 1 {
            let input = MonoPcm(samples);
            self.encoder.encode_to_vec(input, &mut sound)
        } else {
            let input = InterleavedPcm(samples);
            self.encoder.encode_to_vec(input, &mut sound)
        };
        encoded.map_err(refused)?;
        if is_last {
            sound.reserve(max_required_buffer_size(0));
            let flushed = self.encoder.flush_to_vec::<FlushGap>(&mut sound);
            flushed.map_err(refused)?;
        }
        let of_the_head = self.left_of_head.min(sound.len());
        self.left_of_head -= of_the_head;
        sound.drain(..of_the_head);
        let head = match (is_last, is_first) {
            (true, _) => self.finished_head()?,
            (false, true) => vec![0; self.head],
            (false, false) => Vec::new(),
        };
        Ok(Part { head, sound })
    }

    fn finished_head(&self) -> Result<Vec<u8>, Refused> {
        let mut head = Vec::with_capacity(self.encoder.lame_tag_size());
        self.encoder.lame_tag_encode_to_vec(&mut head);
        if self.left_of_head != 0 || head.len() != self.head {
            return Err(Refused);
        }
        Ok(head)
    }
}
