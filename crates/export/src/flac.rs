use std::cell::RefCell;
use std::fmt;
use std::io::{ErrorKind, Seek, SeekFrom, Write};
use std::rc::Rc;

use flac_codec::encode::{FlacSampleWriter, Options};

use crate::container::level;
use crate::encoder::End;
use crate::error::ExportError;

const BITS: u32 = 16;
const BLOCK: u16 = 4_096;
const LONGEST_HEAD: u64 = 5_120;
const LONGEST_FRAME_HEAD: u64 = 32;
const USUAL_SHARE: (u64, u64) = (5, 9);

#[derive(Debug, Default)]
struct Written {
    bytes: Vec<u8>,
    head_at: Option<usize>,
}

#[derive(Debug, Clone, Default)]
struct Sink(Rc<RefCell<Written>>);

impl Write for Sink {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.borrow_mut().bytes.extend(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Seek for Sink {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let mut written = self.0.borrow_mut();
        match to {
            SeekFrom::Current(0) if written.bytes.is_empty() => {}
            SeekFrom::Start(0) => written.head_at = Some(written.bytes.len()),
            _ => return Err(ErrorKind::Unsupported.into()),
        }
        Ok(0)
    }
}

pub struct Flac {
    writer: Option<Box<FlacSampleWriter<Sink>>>,
    sink: Sink,
}

impl fmt::Debug for Flac {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Flac").finish_non_exhaustive()
    }
}

pub fn lens(channels: usize, frames: usize) -> (u64, u64) {
    let sound = (frames * channels) as u64 * u64::from(BITS / 8);
    let blocks = frames.div_ceil(BLOCK.into()) as u64;
    let (part, whole) = USUAL_SHARE;
    let most = LONGEST_HEAD + blocks * LONGEST_FRAME_HEAD + sound;
    (LONGEST_HEAD + sound * part / whole, most)
}

fn refused<E>(_: E) -> ExportError {
    ExportError::Unencodable
}

impl Flac {
    pub fn new(
        sample_rate: u32,
        channels: usize,
        tags: &[(&str, &str)],
    ) -> Result<(Self, Vec<u8>), ExportError> {
        let options = Options::best().block_size(BLOCK).map_err(refused)?;
        let tags = tags.iter().filter(|(_, text)| !text.is_empty());
        let options = tags.fold(options, |options, (name, text)| options.tag(name, text));
        let sink = Sink::default();
        let writer = FlacSampleWriter::new(
            sink.clone(),
            options,
            sample_rate,
            BITS,
            channels as u8,
            None,
        );
        let writer = Some(Box::new(writer.map_err(refused)?));
        let head = sink.0.take().bytes;
        Ok((Self { writer, sink }, head))
    }

    pub fn encode(&mut self, samples: &[f32]) -> Result<Vec<u8>, ExportError> {
        let levels: Vec<i32> = samples.iter().map(|each| level(*each).into()).collect();
        let writer = self.writer.as_mut().ok_or(ExportError::Unencodable)?;
        writer.write(&levels).map_err(refused)?;
        Ok(self.sink.0.take().bytes)
    }

    pub fn finish(&mut self) -> Result<End, ExportError> {
        let writer = self.writer.take().ok_or(ExportError::Unencodable)?;
        writer.finalize().map_err(refused)?;
        let Written { mut bytes, head_at } = self.sink.0.take();
        let head = bytes.split_off(head_at.ok_or(ExportError::Unencodable)?);
        Ok(End { sound: bytes, head })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noise(len: usize) -> Vec<f32> {
        let mut state = 1u32;
        let next = |_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 16) as f32 / 32_768.0 - 1.0
        };
        (0..len).map(next).collect()
    }

    #[test]
    fn the_worst_sound_stays_under_the_most_that_is_told() -> Result<(), ExportError> {
        let longest = "音".repeat(64);
        let tags = [("TITLE", longest.as_str()), ("ARTIST", &longest)];
        for channels in [1, 2] {
            for frames in [1, 15, 16, 4_095, 4_096, 4_097, 100_000] {
                let (mut flac, opened) = Flac::new(48_000, channels, &tags)?;
                let mut len = opened.len();
                for block in noise(frames * channels).chunks(3_000) {
                    len += flac.encode(block)?.len();
                }
                let End { sound, head } = flac.finish()?;
                assert_eq!(head.len(), opened.len());
                len += sound.len();
                let (usual, most) = lens(channels, frames);
                assert!(len as u64 <= most && usual <= most, "{len} {usual} {most}");
            }
        }
        Ok(())
    }

    #[test]
    fn a_sound_without_a_sample_is_refused() -> Result<(), ExportError> {
        let (mut flac, _) = Flac::new(48_000, 2, &[])?;
        assert_eq!(flac.finish().err(), Some(ExportError::Unencodable));
        assert_eq!(flac.encode(&[0.0; 2]), Err(ExportError::Unencodable));
        Ok(())
    }
}
