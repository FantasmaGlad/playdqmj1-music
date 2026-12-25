const KILOBITS: [usize; 15] = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const RATES: [usize; 3] = [44_100, 48_000, 32_000];
const FRAME: usize = 1_152;
const MONO: u8 = 3;

#[derive(Debug, PartialEq, Eq)]
pub struct Frames {
    pub sample_rate: usize,
    pub channels: usize,
    pub kilobits: Vec<usize>,
    pub samples: usize,
}

struct Header {
    kilobits: usize,
    sample_rate: usize,
    channels: usize,
    len: usize,
}

fn header(bytes: &[u8]) -> Result<Header, String> {
    let &[0xFF, 0xFB, rates, mode, ..] = bytes else {
        return Err(format!("no frame in {:x?}", &bytes[..bytes.len().min(4)]));
    };
    let kilobits = *KILOBITS.get(usize::from(rates >> 4)).ok_or("free rate")?;
    let sample_rate = *RATES.get(usize::from(rates >> 2 & 3)).ok_or("no rate")?;
    let padding = usize::from(rates >> 1 & 1);
    Ok(Header {
        kilobits,
        sample_rate,
        channels: if mode >> 6 == MONO { 1 } else { 2 },
        len: FRAME / 8 * kilobits * 1_000 / sample_rate + padding,
    })
}

fn number(bytes: &[u8]) -> usize {
    bytes.iter().fold(0, |n, byte| n << 8 | usize::from(*byte))
}

pub fn read(bytes: &[u8]) -> Result<Frames, String> {
    let first = header(bytes)?;
    let tag = &bytes[if first.channels == 1 { 21 } else { 36 }..first.len];
    let name = if tag.starts_with(b"Info") {
        "Info"
    } else {
        "Xing"
    };
    assert!(tag.starts_with(name.as_bytes()), "{:x?}", &tag[..4]);
    assert_eq!(number(&tag[4..8]), 0xF, "the first frame tells it all");
    let (frames, len) = (number(&tag[8..12]), number(&tag[12..16]));
    assert_eq!(len, bytes.len());
    assert_eq!(&tag[120..124], b"LAME");
    let silence = number(&tag[141..144]);
    let (before, after) = (silence >> 12, silence & 0xFFF);
    let mut kilobits = Vec::new();
    let mut at = first.len;
    while at < bytes.len() {
        let next = header(&bytes[at..])?;
        assert_eq!(
            (next.sample_rate, next.channels),
            (first.sample_rate, first.channels)
        );
        kilobits.push(next.kilobits);
        at += next.len;
    }
    assert_eq!((at, kilobits.len()), (bytes.len(), frames));
    let is_constant = kilobits.iter().all(|each| *each == first.kilobits);
    assert_eq!(name == "Info", is_constant, "{name}");
    Ok(Frames {
        sample_rate: first.sample_rate,
        channels: first.channels,
        samples: frames * FRAME - before - after,
        kilobits,
    })
}
