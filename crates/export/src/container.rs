const SAMPLE_BYTES: u16 = 2;
const FULL_SCALE: f32 = 32_768.0;
const PCM: u16 = 1;
const EXPONENT_OF_ONE: u16 = 16_383;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Container {
    Wav,
    Aiff,
}

impl Container {
    pub fn header(self, sample_rate: u32, channels: usize, frames: usize) -> Vec<u8> {
        let channels = channels as u16;
        let sound = (frames * usize::from(channels * SAMPLE_BYTES)) as u32;
        match self {
            Self::Wav => wav(sample_rate, channels, sound),
            Self::Aiff => aiff(sample_rate, channels, frames as u32, sound),
        }
    }

    pub fn encode(self, samples: &[f32]) -> Vec<u8> {
        let bytes = samples.iter().flat_map(|sample| {
            let level = (sample * FULL_SCALE).round() as i16;
            match self {
                Self::Wav => level.to_le_bytes(),
                Self::Aiff => level.to_be_bytes(),
            }
        });
        bytes.collect()
    }

    pub fn len(self, channels: usize, frames: usize) -> u64 {
        let header = self.header(1, channels, 0).len();
        (header + frames * channels * usize::from(SAMPLE_BYTES)) as u64
    }
}

fn wav(sample_rate: u32, channels: u16, sound: u32) -> Vec<u8> {
    let frame = channels * SAMPLE_BYTES;
    let format: [&[u8]; 6] = [
        &PCM.to_le_bytes(),
        &channels.to_le_bytes(),
        &sample_rate.to_le_bytes(),
        &(sample_rate * u32::from(frame)).to_le_bytes(),
        &frame.to_le_bytes(),
        &(SAMPLE_BYTES * 8).to_le_bytes(),
    ];
    let format = format.concat();
    let format_len = format.len() as u32;
    let parts: [&[u8]; 8] = [
        b"RIFF",
        &(4 + 8 + format_len + 8 + sound).to_le_bytes(),
        b"WAVE",
        b"fmt ",
        &format_len.to_le_bytes(),
        &format,
        b"data",
        &sound.to_le_bytes(),
    ];
    parts.concat()
}

fn extended(rate: u32) -> [u8; 10] {
    let shift = u64::from(rate.max(1)).leading_zeros();
    let exponent = EXPONENT_OF_ONE + (u64::BITS - 1 - shift) as u16;
    let mut bytes = [0; 10];
    bytes[..2].copy_from_slice(&exponent.to_be_bytes());
    bytes[2..].copy_from_slice(&(u64::from(rate) << shift).to_be_bytes());
    bytes
}

fn aiff(sample_rate: u32, channels: u16, frames: u32, sound: u32) -> Vec<u8> {
    let common: [&[u8]; 4] = [
        &channels.to_be_bytes(),
        &frames.to_be_bytes(),
        &(SAMPLE_BYTES * 8).to_be_bytes(),
        &extended(sample_rate),
    ];
    let common = common.concat();
    let common_len = common.len() as u32;
    let sound_len = 8 + sound;
    let parts: [&[u8]; 9] = [
        b"FORM",
        &(4 + 8 + common_len + 8 + sound_len).to_be_bytes(),
        b"AIFF",
        b"COMM",
        &common_len.to_be_bytes(),
        &common,
        b"SSND",
        &sound_len.to_be_bytes(),
        &[0; 8],
    ];
    parts.concat()
}
