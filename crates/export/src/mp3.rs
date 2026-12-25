use crate::error::ExportError;

const FRAME: u64 = 1_152;
const FRAMES_AROUND: u64 = 3;
const LARGEST_BITRATE: u16 = 320;
const LONGEST_TAG: u64 = 1_024;
const TAG_HEADER: [u8; 6] = [b'I', b'D', b'3', 3, 0, 0];
const UTF_16: u8 = 1;
const LITTLE_ENDIAN: u16 = 0xFEFF;

const MEANS: [(u16, u64); 6] = [
    (128, 130),
    (160, 165),
    (192, 190),
    (224, 225),
    (256, 245),
    (320, 245),
];
const SHARE_OF_ONE_CHANNEL: (u64, u64) = (5, 9);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bitrate {
    pub kilobits: u16,
    pub is_variable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Mp3Settings {
    pub sample_rate: u32,
    pub channels: u8,
    pub bitrate: Bitrate,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub settings: Mp3Settings,
    pub samples: Vec<f32>,
    pub is_first: bool,
    pub is_last: bool,
}

impl Bitrate {
    fn mean(self, channels: usize) -> u64 {
        let kilobits = u64::from(self.kilobits);
        if !self.is_variable {
            return kilobits;
        }
        let known = MEANS.iter().find(|(asked, _)| *asked == self.kilobits);
        let mean = known.map_or(kilobits, |(_, mean)| *mean);
        let (part, whole) = SHARE_OF_ONE_CHANNEL;
        if channels == 1 {
            mean * part / whole
        } else {
            mean
        }
    }

    pub fn lens(self, sample_rate: u32, channels: usize, frames: usize) -> (u64, u64) {
        let blocks = (frames as u64).div_ceil(FRAME) + FRAMES_AROUND;
        let len = |kilobits: u64| blocks * FRAME * kilobits * 125 / u64::from(sample_rate);
        let most = LONGEST_TAG + len(LARGEST_BITRATE.into()) + blocks;
        (len(self.mean(channels)), most)
    }
}

fn text_frame(name: [u8; 4], text: &str) -> Vec<u8> {
    let signs = std::iter::once(LITTLE_ENDIAN).chain(text.encode_utf16());
    let text: Vec<u8> = signs.flat_map(u16::to_le_bytes).collect();
    let len = text.len() as u32 + 1;
    [&name, &len.to_be_bytes()[..], &[0, 0, UTF_16], &text].concat()
}

pub fn tag(title: &str, artist: &str) -> Result<Vec<u8>, ExportError> {
    let texts = [(*b"TIT2", title), (*b"TPE1", artist)];
    let given = texts.into_iter().filter(|(_, text)| !text.is_empty());
    let frames: Vec<u8> = given
        .flat_map(|(name, text)| text_frame(name, text))
        .collect();
    if frames.is_empty() {
        return Ok(frames);
    }
    let len = u16::try_from(frames.len()).map_err(|_| ExportError::Unencodable)?;
    let len = [
        0,
        (len >> 14) as u8,
        (len >> 7 & 0x7F) as u8,
        (len & 0x7F) as u8,
    ];
    Ok([&TAG_HEADER, &len[..], &frames].concat())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tag_holds_what_is_given_in_every_script() -> Result<(), ExportError> {
        assert_eq!(tag("", "")?, [0; 0]);
        let told = tag("é音", "")?;
        let expected: [&[u8]; 4] = [
            b"ID3\x03\0\0\0\0\0\x11",
            b"TIT2\0\0\0\x07\0\0",
            b"\x01\xFF\xFE",
            b"\xE9\0\xF3\x97",
        ];
        assert_eq!(told, expected.concat());
        let longest = "\u{1f3b5}".repeat(64);
        let both = tag(&longest, &longest)?;
        let len = both[6..10]
            .iter()
            .fold(0, |len, byte| len << 7 | usize::from(*byte));
        assert_eq!((both.len(), both.len() - 10), (548, len));
        assert!(both.len() as u64 <= LONGEST_TAG);
        assert_eq!(&both[279..283], b"TPE1");
        Ok(())
    }
}
