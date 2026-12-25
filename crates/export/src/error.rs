use std::fmt;

use playdqmj1_song::CompileError;

use crate::console::LARGEST_MUSIC;
use crate::length::MAX_SECONDS;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportError {
    Empty,
    Silent,
    TooLong,
    TooLarge(u64),
    Unplayable,
    Unencodable,
    Halted,
    NoRoom(usize),
    Compile(CompileError),
}

impl fmt::Display for ExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => f.write_str("the song has no step to play"),
            Self::Silent => f.write_str("every track of the song is muted"),
            Self::TooLong => write!(f, "a sound file lasts at most {MAX_SECONDS} seconds"),
            Self::TooLarge(bytes) => {
                write!(f, "the file could hold {bytes} bytes, not less than 4 GiB")
            }
            Self::Unplayable => f.write_str("the synthesizer refuses the song"),
            Self::Unencodable => f.write_str("the encoder refuses the sound"),
            Self::NoRoom(taken) => write!(
                f,
                "the song takes {taken} bytes of memory with its bank and its waves, more than the {LARGEST_MUSIC} that the game has for a music"
            ),
            Self::Halted => {
                f.write_str("the console stops the song: a step holds more settings than it reads")
            }
            Self::Compile(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for ExportError {}

impl From<CompileError> for ExportError {
    fn from(err: CompileError) -> Self {
        Self::Compile(err)
    }
}
