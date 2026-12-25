use playdqmj1_audio::AudioQuality;
use playdqmj1_music_export::{
    Channels, Container, Estimate, ExportError, FileExport, Piece, SoundFormat, SoundOptions,
    estimate,
};
use playdqmj1_song::song::Bank;
use playdqmj1_song::{Instruments, Player, Song, open};

pub const fn options(sample_rate: u32, loops: u32, fade_seconds: f64) -> SoundOptions {
    SoundOptions {
        format: SoundFormat::Pcm(Container::Wav),
        sample_rate,
        channels: Channels::Stereo,
        quality: AudioQuality::Classic,
        loops,
        fade_seconds,
        per_track: false,
        artist: String::new(),
    }
}

pub fn song_of(bytecode: &[u8]) -> Result<Song, String> {
    let mut song = Song::new(String::new(), Bank::Console, Player::default());
    open(&mut song, bytecode).map_err(|err| err.to_string())?;
    Ok(song)
}

pub fn estimated(
    bytecode: &[u8],
    options: &SoundOptions,
) -> Result<Result<Estimate, ExportError>, String> {
    Ok(estimate(&song_of(bytecode)?, options, "wav"))
}

pub fn export(
    bytecode: &[u8],
    options: &SoundOptions,
) -> Result<Result<FileExport, ExportError>, String> {
    let song = song_of(bytecode)?;
    let started = FileExport::new(&song, &Instruments::console(), options, "wav");
    let told = estimate(&song, options, "wav").err();
    assert_eq!(started.as_ref().err(), told.as_ref());
    Ok(started)
}

pub fn written(mut export: FileExport) -> Result<Vec<u8>, String> {
    let mut file = Vec::new();
    let mut before = 0.0;
    while !export.is_done() {
        match export.step().map_err(|err| err.to_string())? {
            Some(Piece::Append(bytes)) => file.extend(bytes),
            Some(Piece::Rewrite { at, bytes }) => {
                file[at as usize..][..bytes.len()].copy_from_slice(&bytes);
            }
            None => {}
        }
        let progress = export.progress();
        assert!(progress >= before && progress <= 1.0);
        assert_eq!(export.bytes(), file.len() as u64);
        before = progress;
    }
    assert!((before - 1.0).abs() < f64::EPSILON);
    assert_eq!(export.step(), Ok(None));
    Ok(file)
}

pub fn finished(bytecode: &[u8], options: &SoundOptions) -> Result<Vec<u8>, String> {
    written(export(bytecode, options)?.map_err(|err| err.to_string())?)
}

#[derive(Debug, PartialEq)]
pub struct File {
    pub rate: u32,
    pub channels: usize,
    pub frames: usize,
    pub sound: Vec<i32>,
}

pub fn samples(bytes: &[u8], read: impl Fn([u8; 2]) -> i16) -> Vec<i32> {
    let samples = bytes.as_chunks().0.iter();
    samples.map(|sample| read(*sample).into()).collect()
}

struct Reader<'a> {
    bytes: &'a [u8],
    is_little: bool,
}

impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> Result<&'a [u8], String> {
        let (taken, left) = self.bytes.split_at_checked(len).ok_or("a file cut short")?;
        self.bytes = left;
        Ok(taken)
    }

    fn number(&mut self, len: usize) -> Result<usize, String> {
        let mut bytes = self.take(len)?.to_vec();
        if self.is_little {
            bytes.reverse();
        }
        Ok(bytes.iter().fold(0, |n, byte| n << 8 | usize::from(*byte)))
    }

    fn chunk(&mut self, name: &[u8]) -> Result<Self, String> {
        assert_eq!(self.take(4)?, name);
        let len = self.number(4)?;
        Ok(Self {
            bytes: self.take(len)?,
            ..*self
        })
    }
}

fn read_aiff(reader: &mut Reader<'_>) -> Result<File, String> {
    let mut common = reader.chunk(b"COMM")?;
    let (channels, frames) = (common.number(2)?, common.number(4)?);
    assert_eq!(common.number(2)?, 16);
    let exponent = common.number(2)? as f64 - 16_383.0 - 63.0;
    let mantissa = common.number(8)? as f64;
    assert!(mantissa >= 2.0f64.powi(63) && common.bytes.is_empty());
    let mut sound = reader.chunk(b"SSND")?;
    assert_eq!((sound.number(4)?, sound.number(4)?), (0, 0));
    Ok(File {
        rate: (mantissa * exponent.exp2()) as u32,
        channels,
        frames,
        sound: samples(sound.bytes, i16::from_be_bytes),
    })
}

fn read_wav(reader: &mut Reader<'_>) -> Result<File, String> {
    let mut format = reader.chunk(b"fmt ")?;
    assert_eq!(format.number(2)?, 1);
    let (channels, rate) = (format.number(2)?, format.number(4)?);
    assert_eq!(format.number(4)?, rate * channels * 2);
    assert_eq!((format.number(2)?, format.number(2)?), (channels * 2, 16));
    let sound = reader.chunk(b"data")?.bytes;
    Ok(File {
        rate: rate as u32,
        channels,
        frames: sound.len() / (2 * channels),
        sound: samples(sound, i16::from_le_bytes),
    })
}

pub fn read(bytes: &[u8]) -> Result<File, String> {
    let is_little = bytes.starts_with(b"RIFF");
    let mut whole = Reader { bytes, is_little };
    let name = if is_little { b"RIFF" } else { b"FORM" };
    let mut form = whole.chunk(name)?;
    assert_eq!(whole.bytes.len(), 0);
    let kind = form.take(4)?;
    assert_eq!(kind, if is_little { b"WAVE" } else { b"AIFF" });
    let file = if is_little {
        read_wav(&mut form)
    } else {
        read_aiff(&mut form)
    };
    assert_eq!(form.bytes.len(), 0);
    file
}
